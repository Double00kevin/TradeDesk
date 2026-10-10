"""Independent V2-style R|Protocol connection. No SDK imports or IO at import.

Only ticker/history are constructed. Separate from offline provider transports
and retired .NET paths. The launcher connects only; no subscriptions or orders.
"""
import asyncio
from datetime import datetime, timezone
import hashlib
import importlib
import json
import logging
from pathlib import Path
import re
import ssl
import sys

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_CONFIG = {
    "system_name": "Rithmic Paper Trading",
    "gateway": "rprotocol.rithmic.com:443",
    "app_name": "ttdv2_data_only",
    "app_version": "0.1.0",
    "plants": ["ticker", "history"],
}
VERSIONS = {"async_rithmic": "1.6.2", "pattern_kit": "2.0.0", "websockets": "14.2", "google.protobuf": "4.25.9", "pytz": "2026.4", "tzlocal": "5.4.4", "tzdata": "2026.4"}
SHARED = frozenset({10, 12, 14, 16, 18})
ALLOWED_REQUESTS = {"ticker": SHARED | {100, 109, 111, 113}, "history": SHARED | {200, 202, 204, 206}}
ACCOUNT_FIELDS = frozenset({"account_id", "fcm_id", "ib_id", "user_type"})


class DataOnlyViolation(ValueError):
    pass


class ProtocolLoginError(RuntimeError):
    pass


def configuration():
    value = json.loads((ROOT / "config/rithmic_protocol.json").read_text(encoding="utf-8"))
    if value != PUBLIC_CONFIG:
        raise DataOnlyViolation("Configuration differs from this reviewed Phidias preparation")
    return value


def verify_bundle(bundle=None):
    bundle = Path(bundle or ROOT / "runtime/rithmic-protocol/bundle").resolve(strict=True)
    if not bundle.is_relative_to(ROOT / "runtime/rithmic-protocol"):
        raise DataOnlyViolation("SDK must be independent and inside TradeDesk runtime")
    manifest = json.loads((bundle / "bundle-manifest.json").read_text(encoding="utf-8"))
    if not manifest["files"]:
        raise DataOnlyViolation("Empty bundle manifest")
    for relative, expected in manifest["files"].items():
        path = (bundle / relative).resolve(strict=True)
        if not path.is_relative_to(bundle) or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise DataOnlyViolation("SDK bundle file/hash mismatch")
    return bundle


def load_sdk(bundle=None):
    bundle = verify_bundle(bundle)
    # SDK exceptions and DEBUG protobuf dumps can contain login requests. Never
    # format or collect them. Our public status records are emitted separately.
    for name in ("rithmic", "websockets"):
        logger = logging.getLogger(name)
        logger.handlers = [logging.NullHandler()]
        logger.propagate = False
        logger.setLevel(1000)
    if str(bundle) not in sys.path:
        sys.path.insert(0, str(bundle))
    for name, expected in VERSIONS.items():
        module = importlib.import_module(name)
        if not Path(module.__file__).resolve().is_relative_to(bundle):
            raise DataOnlyViolation("SDK dependency loaded outside independent bundle")
        if name != "tzlocal" and module.__version__ != expected:
            raise DataOnlyViolation("SDK dependency version mismatch")
    from importlib.metadata import version
    if version("tzlocal") != VERSIONS["tzlocal"]:
        raise DataOnlyViolation("tzlocal version mismatch")
    logging.getLogger("rithmic").handlers = [logging.NullHandler()]
    logging.getLogger("rithmic").setLevel(1000)  # SDK logger initializer sets INFO.
    from async_rithmic.client import _setup_ssl_context
    from async_rithmic.objects import RetrySettings
    from async_rithmic.plants import TickerPlant, HistoryPlant
    from async_rithmic.helpers.concurrency import try_acquire_lock
    from async_rithmic import protocol_buffers as pb
    from pattern_kit import Event
    return bundle, _setup_ssl_context, RetrySettings, TickerPlant, HistoryPlant, try_acquire_lock, pb, Event


class PublicStatus:
    """Only locally defined events, plant names, numeric codes and error types.

    No exception text/tracebacks, protobufs, account fields or environment values.
    """
    def __init__(self, path=None, output=print):
        self.path = path
        self.output = output

    def __call__(self, event, plant=None, error=None, code=None):
        row = {"utc": datetime.now(timezone.utc).isoformat(), "event": event}
        if plant in {"ticker", "history"}:
            row["plant"] = plant
        if error is not None:
            name = type(error).__name__
            row["errorType"] = name if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,80}", name) else "Exception"
            if isinstance(error, ssl.SSLError):
                row["category"] = "TLS"
            elif isinstance(error, OSError):
                row["category"] = "OS/transport"
                number = getattr(error, "winerror", None)
                if isinstance(number, int):
                    row["winerror"] = number
        if code is not None and re.fullmatch(r"-?[0-9]{1,16}", str(code)):
            row["rpCode"] = str(code)
        text = json.dumps(row, separators=(",", ":"))
        self.output(text)
        if self.path is not None:
            with self.path.open("a", encoding="utf-8") as stream:
                stream.write(text + "\n")


def create_client(user, password, status, sdk=None):
    config = configuration()  # Validate before retaining credentials/constructing SDK.
    _, setup_ssl, RetrySettings, TickerPlant, HistoryPlant, lock, pb, Event = sdk or load_sdk()
    from websockets.protocol import CLOSED

    class GuardedPlant:
        def _validate_request(self, request):
            if request.template_id not in ALLOWED_REQUESTS[self.plant_type]:
                raise DataOnlyViolation("Request outside ticker/history allowlist")
            if ACCOUNT_FIELDS & {field.name for field, _ in request.ListFields()}:
                raise DataOnlyViolation("Account/order context forbidden")
            if request.template_id == 10:
                expected = 1 if self.plant_type == "ticker" else 3
                if request.infra_type != expected or request.system_name != config["system_name"] or request.app_name != config["app_name"] or request.app_version != config["app_version"]:
                    raise DataOnlyViolation("Login identity or plant differs from reviewed data-only path")
            if request.template_id == 100 and request.update_bits not in {1, 2, 3}:
                raise DataOnlyViolation("Only trades/BBO permitted")

        def _build_request(self, **kwargs):
            if kwargs.get("template_id") not in ALLOWED_REQUESTS[self.plant_type] or any(kwargs.get(k) is not None for k in ACCOUNT_FIELDS):
                raise DataOnlyViolation("Order/account request rejected before SDK construction")
            request = super()._build_request(**kwargs)
            self._validate_request(request)
            return request

        def _convert_request_to_bytes(self, request):
            self._validate_request(request)
            return super()._convert_request_to_bytes(request)

        async def _send_and_collect(self, template_id, **kwargs):
            # No account lookup through the SDK's order plant.
            if kwargs.get("account_id") is not None or template_id not in ALLOWED_REQUESTS[self.plant_type]:
                raise DataOnlyViolation("Account/order collection forbidden")
            kwargs["account_id"] = None
            responses = await super()._send_and_collect(template_id, **kwargs)
            if template_id == 10:
                response = responses[0] if responses else None
                if response is None or not response.rp_code or response.rp_code[0] != "0" or response.heartbeat_interval <= 1:
                    raise ProtocolLoginError("No successful login/valid heartbeat evidence")
                self.login_confirmed = True
            return responses

        async def _send(self, message, template_id=None):
            # Validate even serialized direct sends. No SDK reconnect/resend.
            if len(message) < 4 or int.from_bytes(message[:4], "big", signed=True) != len(message) - 4:
                raise DataOnlyViolation("Invalid Protocol frame")
            base = pb.base_pb2.Base()
            base.ParseFromString(message[4:])
            if base.template_id not in ALLOWED_REQUESTS[self.plant_type]:
                raise DataOnlyViolation("Forbidden serialized request")
            from async_rithmic.plants.base import TEMPLATES_MAP
            request = TEMPLATES_MAP[base.template_id]()
            request.ParseFromString(message[4:])
            self._validate_request(request)
            try:
                async with lock(self, context="data_only_send"):
                    await self.ws.send(message)
            except Exception as exc:
                self.client.fail(self.plant_type, exc)
                raise

        async def _start_background_tasks(self):
            await self._start_io_tasks()  # No SDK reconnect task for this diagnostic.

        async def _recv_loop(self):
            try:
                while True:
                    await self._inbound_queue.put(await self._recv())
            except asyncio.CancelledError:
                return
            except Exception as exc:
                self.client.fail(self.plant_type, exc)

        async def _process_response(self, response):
            if response.template_id in {75, 77}:
                code = response.rp_code[0] if getattr(response, "rp_code", []) else None
                self.client.fail(self.plant_type, ProtocolLoginError(), code)
                return True
            if response.template_id == 11 and response.rp_code and response.rp_code[0] != "0":
                self.client.fail(self.plant_type, ProtocolLoginError(), response.rp_code[0])
                return True
            return await super()._process_response(response)

        async def _process_loop(self):
            try:
                while True:
                    buffer = await self._inbound_queue.get()
                    response = self._convert_bytes_to_response(buffer)
                    await self._process_response(response)
            except asyncio.CancelledError:
                return
            except Exception as exc:
                self.client.fail(self.plant_type, exc)

        async def _heartbeat_loop(self):
            try:
                while True:
                    await asyncio.sleep(self.heartbeat_interval - 1)
                    await self._send_heartbeat()
            except asyncio.CancelledError:
                return
            except Exception as exc:
                self.client.fail(self.plant_type, exc)

        async def _logout(self):
            # SDK _logout swallows errors. Preserve request bytes, expose failure
            # through a public type only; never claim server logout confirmation.
            request = self._build_request(template_id=12)
            await self._send(self._convert_request_to_bytes(request), template_id=12)

    class SafeTicker(GuardedPlant, TickerPlant):
        pass

    class SafeHistory(GuardedPlant, HistoryPlant):
        pass

    class DataOnlyClient:
        def __init__(self):
            self.credentials = dict(user=user, password=password, system_name=config["system_name"], app_name=config["app_name"], app_version=config["app_version"], gateway="wss://" + config["gateway"])
            self.ssl_context = setup_ssl()  # Unchanged SDK trust anchor + hostname checks.
            self.retry_settings = RetrySettings(max_retries=1, timeout=30.0, jitter_range=None)
            self.failed = asyncio.Event()
            self.stopping = False
            self.current_plant = None
            self.confirmed = set()
            for event in ("on_connected", "on_disconnected", "on_tick", "on_time_bar", "on_order_book", "on_market_depth", "on_historical_tick", "on_historical_time_bar"):
                setattr(self, event, Event())
            # Never construct/delegate order, PnL or repository plants/APIs.
            self.plants = {"ticker": SafeTicker(self), "history": SafeHistory(self)}
            for plant in self.plants.values():
                plant.login_confirmed = False
            self.on_connected += self.connected
            self.on_disconnected += self.disconnected

        def connected(self, name):
            if self.failed.is_set() or not self.plants[name].login_confirmed:
                raise ProtocolLoginError("Connection event without successful login")
            self.confirmed.add(name)
            status("LOGIN_COMPLETE", name, code=0)

        def disconnected(self, name):
            if not self.stopping:
                self.fail(name, ConnectionError())

        def fail(self, name, error, code=None):
            if self.stopping:
                return
            self.confirmed.clear()
            if not self.failed.is_set():
                status("CONNECTION_NOT_CONFIRMED", name, error, code)
                self.failed.set()

        async def connect(self):
            for name, plant in self.plants.items():
                self.current_plant = name
                status("OPEN_AND_SYSTEM_CHECK" if name == "ticker" else "OPEN", name)
                await plant._connect()  # SDK ticker system-info probe/close/reopen retained.
                status("LOGIN_REQUEST", name)
                await plant._start_background_tasks()
                await plant._login()
                if self.failed.is_set() or not plant.login_confirmed or not plant.is_connected:
                    raise ProtocolLoginError("Disconnected/uncertain during startup")
                await asyncio.sleep(0.1)  # SDK's original plant-connect delay.
            if self.confirmed != {"ticker", "history"}:
                raise ProtocolLoginError("Both plant logins required")

        async def disconnect(self):
            self.stopping = True
            self.confirmed.clear()
            complete = True
            for name, plant in self.plants.items():
                await plant._stop_background_tasks()
                if plant.is_connected:
                    try:
                        await asyncio.wait_for(plant._logout(), timeout=5.0)
                        status("LOGOUT_SENT_NOT_ACKNOWLEDGED", name)
                    except Exception as exc:
                        complete = False
                        status("LOGOUT_SEND_UNCONFIRMED", name, exc)
                if plant.ws is not None:
                    try:
                        await asyncio.wait_for(plant.ws.close(1000, "Closing Connection"), timeout=5.0)
                    except Exception as exc:
                        complete = False
                        status("CLOSE_UNCONFIRMED", name, exc)
                if plant.ws is not None and plant.ws.state != CLOSED:
                    complete = False
                    status("CLOSE_UNCONFIRMED", name)
                plant.request_manager.requests.clear()
            self.credentials.clear()
            status("LOCAL_CLEANUP_COMPLETE" if complete else "LOCAL_CLEANUP_UNCONFIRMED")
            return complete

    return DataOnlyClient()
