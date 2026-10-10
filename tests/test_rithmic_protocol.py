"""Real cached 1.6.2 SDK/protobufs with fake WebSockets; no credentials/network.

Run with the independent Python 3.12 interpreter and prepared TradeDesk bundle.
No legacy imports, real IO, provider success or conformance inference.
"""
import asyncio
import contextlib
import importlib.util
import io
import json
import logging
from pathlib import Path
import socket
import sys
import unittest
from unittest.mock import patch

if __name__ != "__main__":
    raise unittest.SkipTest("Optional R|Protocol SDK checks: run this file directly with its prepared independent bundle")

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from engine.rithmic_protocol import DataOnlyViolation, ProtocolLoginError, PublicStatus, create_client, load_sdk

SDK = load_sdk()
from async_rithmic import protocol_buffers as pb
from async_rithmic.plants.base import TEMPLATES_MAP
from async_rithmic.plants.order import OrderPlant
from async_rithmic.plants.pnl import PnlPlant
from async_rithmic.plants.repository import RepositoryPlant
from websockets.protocol import OPEN, CLOSING, CLOSED

spec = importlib.util.spec_from_file_location("protocol_connection_entry", ROOT / "scripts/rithmic_protocol/connection.py")
entry = importlib.util.module_from_spec(spec)
spec.loader.exec_module(entry)


def forbidden(*args, **kwargs):
    raise AssertionError("Real network/credentials/order/PnL/repository forbidden")


ORIGINAL_SOCKET = socket.socket


class SocketType(type):
    def __instancecheck__(cls, instance):
        # Windows Proactor tests the type of its already-created control socket.
        return isinstance(instance, ORIGINAL_SOCKET)


class DeniedSocket(metaclass=SocketType):
    def __new__(cls, *args, **kwargs):
        return forbidden()


def frame(message):
    blob = message.SerializeToString()
    return len(blob).to_bytes(4, "big", signed=True) + blob


class FakeWebSocket:
    def __init__(self, network):
        self.network = network
        self.state = OPEN
        self.messages = asyncio.Queue()

    async def send(self, data):
        assert int.from_bytes(data[:4], "big", signed=True) == len(data) - 4
        base = pb.base_pb2.Base()
        base.ParseFromString(data[4:])
        request = TEMPLATES_MAP[base.template_id]()
        request.ParseFromString(data[4:])
        self.network.wire.append(request)
        if base.template_id == 16:
            await self.messages.put(frame(pb.response_rithmic_system_info_pb2.ResponseRithmicSystemInfo(template_id=17, rp_code=["0"], system_name=["Rithmic Paper Trading"])))
        elif base.template_id == 10:
            code = "1" if self.network.reject_history and request.infra_type == 3 else "0"
            await self.messages.put(frame(pb.response_login_pb2.ResponseLogin(template_id=11, rp_code=[code, "SYNTHETIC_SECRET_DETAIL"], user_msg=list(request.user_msg), heartbeat_interval=self.network.heartbeat_interval)))
        elif base.template_id == 18:
            await self.messages.put(frame(pb.response_heartbeat_pb2.ResponseHeartbeat(template_id=19, rp_code=["0"])))

    async def recv(self):
        result = await self.messages.get()
        if isinstance(result, Exception):
            self.state = CLOSED
            raise result
        return result

    async def close(self, *args):
        self.state = CLOSED


class FakeNetwork:
    def __init__(self, reject_history=False):
        self.reject_history = reject_history
        self.heartbeat_interval = 30
        self.sockets = []
        self.wire = []

    async def connect(self, uri, **kwargs):
        assert uri == "wss://rprotocol.rithmic.com:443"
        assert kwargs["ssl"].check_hostname and kwargs["ssl"].verify_mode != 0
        assert kwargs["ping_interval"] == 60 and kwargs["ping_timeout"] == 50
        ws = FakeWebSocket(self)
        self.sockets.append(ws)
        return ws


class ProtocolTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.guards = contextlib.ExitStack()
        # The event loop already owns local scheduling sockets. All subsequent
        # socket creation/DNS and secret prompting are forbidden in these checks.
        self.loop_errors = []
        asyncio.get_running_loop().set_exception_handler(lambda loop, context: self.loop_errors.append(context.get("message")))
        self.guards.enter_context(patch("socket.socket", DeniedSocket))
        for target in ("socket.create_connection", "socket.getaddrinfo", "getpass.getpass"):
            self.guards.enter_context(patch(target, forbidden))
        for cls in (OrderPlant, PnlPlant, RepositoryPlant):
            self.guards.enter_context(patch.object(cls, "__init__", forbidden))
        self.guards.enter_context(patch("os.getenv", forbidden))
        self.rows = []
        self.status = PublicStatus(output=self.rows.append)
        self.client = create_client("SYNTHETIC_LOGIN", "SYNTHETIC_PASSWORD", self.status, sdk=SDK)

    async def asyncTearDown(self):
        await self.client.disconnect()
        self.guards.close()
        self.assertEqual(self.loop_errors, [])

    async def test_actual_sdk_sequence_identity_and_zero_order_boundary(self):
        network = FakeNetwork()
        with patch("websockets.connect", network.connect):
            await asyncio.wait_for(self.client.connect(), timeout=3)
        self.assertEqual(len(network.sockets), 3)  # system-info probe then ticker and history.
        self.assertEqual([r.template_id for r in network.wire], [16, 10, 18, 10, 18])
        self.assertEqual([r.infra_type for r in network.wire if r.template_id == 10], [1, 3])
        for request in network.wire:
            if request.template_id == 10:
                self.assertEqual((request.system_name, request.app_name, request.app_version, request.template_version), ("Rithmic Paper Trading", "ttdv2_data_only", "0.1.0", "3.9"))
        self.assertEqual(set(self.client.plants), {"ticker", "history"})
        self.assertEqual(self.client.confirmed, {"ticker", "history"})
        self.assertFalse(any(hasattr(self.client, name) for name in ("submit_order", "accounts", "fcm_id", "ib_id", "get_account_list")))
        self.assertFalse(any(t.get_name() == "reconnect_loop" for p in self.client.plants.values() for t in p._bg_tasks))
        self.assertEqual(self.client.retry_settings.max_retries, 1)
        self.assertEqual([json.loads(r)["event"] for r in self.rows].count("LOGIN_COMPLETE"), 2)
        await self.client.disconnect()
        self.assertEqual([r.template_id for r in network.wire][-2:], [12, 12])
        self.assertTrue(all(s.state == CLOSED for s in network.sockets))
        self.assertFalse(self.client.credentials)

    async def test_templates_fields_and_serialized_orders_are_rejected(self):
        for plant in self.client.plants.values():
            for template in (300, 302, 312, 314, 316, 330, 342, 400, 500, 3504):
                with self.assertRaises(DataOnlyViolation):
                    plant._build_request(template_id=template)
            with self.assertRaises(DataOnlyViolation):
                plant._build_request(template_id=18, account_id="SYNTHETIC_ACCOUNT")
            request = pb.request_new_order_pb2.RequestNewOrder(template_id=312)
            with self.assertRaises(DataOnlyViolation):
                plant._convert_request_to_bytes(request)
            with self.assertRaises(DataOnlyViolation):
                await plant._send(frame(request), template_id=312)
            with self.assertRaises(DataOnlyViolation):
                plant._build_request(template_id=10, infra_type=2, system_name="Rithmic Paper Trading", app_name="ttdv2_data_only", app_version="0.1.0")
        with self.assertRaises(DataOnlyViolation):
            self.client.plants["ticker"]._build_request(template_id=100, update_bits=4)

    async def test_rejected_second_login_never_reports_full_connection_or_retries(self):
        network = FakeNetwork(reject_history=True)
        with patch("websockets.connect", network.connect):
            result = await asyncio.wait_for(entry.session(self.client, self.status), timeout=3)
        self.assertEqual(result, 2)
        self.assertFalse(self.client.confirmed)
        self.assertEqual(len(network.sockets), 3)
        self.assertEqual([r.infra_type for r in network.wire if r.template_id == 10], [1, 3])
        events = [json.loads(row) for row in self.rows]
        self.assertFalse(any(row["event"] == "CONNECTED_TICKER_AND_HISTORY" for row in events))
        self.assertTrue(any(row.get("rpCode") == "1" for row in events))
        self.assertNotIn("SYNTHETIC", "\n".join(self.rows))

    async def test_forced_logout_clears_confirmation_and_stops_without_reconnect(self):
        network = FakeNetwork()
        with patch("websockets.connect", network.connect):
            await asyncio.wait_for(self.client.connect(), timeout=3)
            await network.sockets[-1].messages.put(frame(pb.forced_logout_pb2.ForcedLogout(template_id=77)))
            await asyncio.wait_for(self.client.failed.wait(), timeout=1)
            await asyncio.sleep(0)
        self.assertFalse(self.client.confirmed)
        self.assertEqual(len(network.sockets), 3)
        self.assertTrue(any(json.loads(r)["event"] == "CONNECTION_NOT_CONFIRMED" for r in self.rows))

    async def test_transport_failure_is_reported_without_exception_credentials(self):
        network = FakeNetwork()
        with patch("websockets.connect", network.connect):
            await asyncio.wait_for(self.client.connect(), timeout=3)
            await network.sockets[-1].messages.put(OSError("SYNTHETIC_PASSWORD SYNTHETIC_LOGIN"))
            await asyncio.wait_for(self.client.failed.wait(), timeout=1)
        self.assertFalse(self.client.confirmed)
        self.assertNotIn("SYNTHETIC", "\n".join(self.rows))
        self.assertTrue(any(json.loads(r).get("errorType") == "OSError" for r in self.rows))

    async def test_operator_stop_cleans_up_both_plants(self):
        network = FakeNetwork()
        with patch("websockets.connect", network.connect), contextlib.redirect_stdout(io.StringIO()):
            task = asyncio.create_task(entry.session(self.client, self.status))
            for _ in range(200):
                if any(json.loads(r)["event"] == "CONNECTED_TICKER_AND_HISTORY" for r in self.rows):
                    break
                await asyncio.sleep(0.005)
            else:
                self.fail("No mocked full login evidence")
            task.cancel()
            self.assertEqual(await task, 0)
        self.assertTrue(all(s.state == CLOSED for s in network.sockets))
        self.assertEqual([r.template_id for r in network.wire][-2:], [12, 12])

    async def test_preview_check_and_help_never_prompt_or_connect(self):
        with patch("websockets.connect", forbidden), contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(entry.main([]), 0)
            self.assertEqual(entry.main(["--check"]), 0)
            with self.assertRaises(SystemExit) as stop:
                entry.main(["--help"])
            self.assertEqual(stop.exception.code, 0)
        self.assertNotIn("SYNTHETIC", out.getvalue())

    async def test_missing_login_evidence_and_sdk_debug_dumps_cannot_pass(self):
        plant = self.client.plants["ticker"]
        with self.assertRaises(ProtocolLoginError):
            self.client.connected("ticker")
        stream = io.StringIO()
        handler = logging.StreamHandler(stream)
        logging.getLogger().addHandler(handler)
        try:
            logging.getLogger("rithmic.plant.ticker").debug("SYNTHETIC_PASSWORD")
            logging.getLogger("rithmic.plant.history").error("SYNTHETIC_PASSWORD")
        finally:
            logging.getLogger().removeHandler(handler)
        self.assertEqual(stream.getvalue(), "")
        self.assertFalse(plant.login_confirmed)

    async def test_invalid_login_heartbeat_is_not_success(self):
        network = FakeNetwork()
        network.heartbeat_interval = 0
        with patch("websockets.connect", network.connect):
            result = await asyncio.wait_for(entry.session(self.client, self.status), timeout=3)
        self.assertEqual(result, 2)
        self.assertFalse(any(json.loads(r)["event"] == "LOGIN_COMPLETE" for r in self.rows))
        self.assertFalse(self.client.confirmed)

    async def test_cleanup_waits_for_a_closing_socket(self):
        network = FakeNetwork()
        socket = FakeWebSocket(network)
        socket.state = CLOSING
        self.client.plants["ticker"].ws = socket
        self.assertTrue(await self.client.disconnect())
        self.assertEqual(socket.state, CLOSED)


if __name__ == "__main__":
    unittest.main()
