"""Separate, manual Test TS-only idle session. Plan is offline; start is user handoff.
No Capture/Store, account/order API, market data, reconnect or persistence.
"""
import argparse, getpass, hashlib, json, queue, subprocess, sys, threading, time, warnings, re, uuid, os
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from scripts.rithmic_connection import ROOT, SDK_HASH, public_config, write_all, kill_owned_child, close_owned_pipes

CONFIG=ROOT/'runtime/rithmic-plugin-probe/paper-plugin-candidate.config'
BIN=ROOT/'runtime/rithmic-live/bin'
LOG_ROOT=ROOT/'runtime/rithmic-conformance-diagnostics'
AUX_ENV='RAPI_ENABLE_AUX_CONNECTION_LOG'
IO_TIMEOUT=10
READER_JOIN_TIMEOUT=2
STATES={'connecting','test-ts-login-starting','test-ts-login-complete','test-ts-idle','forced-logout','login-rejected','disconnect','sdk-error','administrative-error','invalid-control','owner-closed','control-failed','login-timeout','lifetime-complete','owner-heartbeat-timeout','operator-stop','cleanup-returned','cleanup-incomplete','diagnostic-cap','transport-cap'}
TRANSPORT=re.compile(r'transport\|([1-9]|1[0-6])\|(constructor|login|login-wait|idle|cleanup)\|(admin|session)\|((?:no-detail|oversized-detail|unclassified-detail|tls-certificate-validation|tls-certificate-name|tls-handshake)\|0|socket-refused\|10061|socket-timeout\|10060|socket-reset\|10054|socket-name-resolution\|11001|socket-network-unreachable\|10051)')
DIAGNOSTIC=re.compile(r'diagnostic\|([1-9][0-9]?)\|(constructor|login|login-wait|idle|cleanup)\|(admin|session)\|(ConnectionOpened|ConnectionClosed|ConnectionBroken|LoginComplete|LoginFailed|ForcedLogout|QuietHeartbeat|ServiceError|ShutdownSignal|Other)\|(Undefined|MarketData|TradingSystem|History|PnL|Repository|Other)\|(-?(?:0|[1-9][0-9]{0,9}))')
EXPECTED={
 'DomainName':'rithmic_uat_dmz_domain',
 'DmnSrvrAddr':'rituz00100.00.rithmic.com:65000~rituz00100.00.rithmic.net:65000~rituz00100.00.theomne.net:65000~rituz00100.00.theomne.com:65000',
 'LicSrvrAddr':'rituz00100.00.rithmic.com:56000~rituz00100.00.rithmic.net:56000~rituz00100.00.theomne.net:56000~rituz00100.00.theomne.com:56000',
 'LocBrokAddr':'rituz00100.00.rithmic.com:64100',
 'LoggerAddr':'rituz00100.00.rithmic.com:45454~rituz00100.00.rithmic.net:45454~rituz00100.00.theomne.net:45454~rituz00100.00.theomne.com:45454'}

def configuration(path):
    text,values=public_config(path)
    if any(values[k]!=v for k,v in EXPECTED.items()):raise ValueError('test-configuration-required')
    return text,values

def disclose(values,seconds,local_sdk_log=False,aux_connection_log=False):
    print('kehi:TradeDesk.RithmicBridge / 0.1.0; separate Rithmic Test TS-only idle conformance session')
    print('Official Test/Orangeburg constructor configuration; TS login_agent_opc; direct Test connection, not a desk fallback.')
    print('TS authentication uses one orders-session slot. No order/account API calls; unsolicited SDK callbacks are discarded.')
    print('MD/IH/PnL/repository omitted. No subscriptions, history, MBO, Store, recording or reconnect; credential input stays hidden/in private pipe.')
    if local_sdk_log:
        print('OPT-IN SENSITIVE LOCAL SDK LOG: SDK logs may include credentials, account/identity/session/endpoint details; no exclusion guarantee.')
        print('Fresh capture under '+str(LOG_ROOT)+'/<UTC-unique-id>/rapi; SDK numbered files start rapi.000, normal rollover about500MB.')
        print('One60-second attempt after confirmed login; no strict byte/retention cap. No automatic upload, redaction, deletion or retry. Files remain sensitive.')
        if aux_connection_log:print('AUX opt-in: owned child only sets RAPI_ENABLE_AUX_CONNECTION_LOG=yes before first REngine; additional sensitive .aux-suffix files in the same fresh folder.')
    else:print('Default SDK local logging off; own credentials/logs are not persisted.')
    print('Constructor administrative/license/logger network IO and foreground Test credential transmission occur on start.')
    print('Lifetime after confirmed TS login: %d seconds (60..3600); Ctrl+C requests logout/shutdown; heartbeat loss stops; no automatic restart.'%seconds)
    print('Login deadline15s, constructor watchdog25s, owner heartbeat10s, cleanup watchdog10s; forced termination may leave provider logout unverified.')
    print('Initial TS ConnectionBroken permits SDK internal recovery only until the fixed15s login deadline; one constructor/login, no deadline renewal. Post-login break stops.')
    print('Each private/control pipe write has an independent10s owned-child kill watchdog; local reader/pipe cleanup is reported separately.')
    print('This finite window may expire before RAPI observes the session; no automatic extension or restart.')
    print('Bounded alert-message classifier emits fixed transport categories only; callback raw text discarded. SDK TraceSource stays off; LogFilePath '+('explicitly opted in' if local_sdk_log else 'null')+'.')
    print('User first personally verifies Test login and outstanding agreements in RTrader/Pro. SDK may retain strings/log internally; no zeroization guarantee.')
    print('No conformance approval asserted. Notify RAPI only after actual test-ts-login-complete, while session remains connected, through separately authorized human follow-up.')
    for key in EXPECTED:print(key+': '+values[key])

def reader(stream,target):
    ordinal=0;transport_ordinal=0
    try:
        while True:
            line=stream.readline(130)
            if not line:target.put(('eof',None),timeout=1);return
            state=line.decode('ascii').strip()
            if len(line)>128 or not line.endswith(b'\n'):raise ValueError('status-contract')
            match=DIAGNOSTIC.fullmatch(state)
            if match:
                if int(match[1])!=ordinal+1 or int(match[1])>64 or not -2147483648<=int(match[6])<=2147483647:raise ValueError('diagnostic-contract')
                ordinal+=1;target.put(('diagnostic',state),timeout=1)
            elif TRANSPORT.fullmatch(state):
                match=TRANSPORT.fullmatch(state)
                if int(match[1])!=transport_ordinal+1:raise ValueError('transport-contract')
                transport_ordinal+=1;target.put(('transport',state),timeout=1)
            elif state in STATES:target.put(('state',state),timeout=1)
            else:raise ValueError('status-contract')
    except Exception:
        try:target.put(('error',None),timeout=1)
        except queue.Full:pass

def bounded_write(process,data,timeout=None):
    # The caller never enters a potentially blocking write/flush. Independent
    # timer owns this exact child handle; even an unresponsive fake pipe cannot
    # trap the owner thread. Real unbuffered pipes unblock when child is killed.
    timeout=IO_TIMEOUT if timeout is None else timeout
    done=threading.Event();failed=[]
    def send():
        try:write_all(process.stdin,data)
        except BaseException:failed.append(True)
        finally:done.set()
    worker=threading.Thread(target=send,daemon=True)
    guard=threading.Timer(timeout,kill_owned_child,args=(process,));guard.daemon=True
    guard.start();worker.start()
    try:
        if not done.wait(timeout):
            kill_owned_child(process);worker.join(timeout=.2);raise TimeoutError('private-pipe-timeout')
        if failed:raise BrokenPipeError('private-pipe-failed')
    finally:guard.cancel();guard.join(timeout=.2)

def reserve_log_path():
    from datetime import datetime,timezone
    root=LOG_ROOT.absolute()
    if root.resolve()!=root:raise ValueError('log-root-redirected')
    root.mkdir(parents=True,exist_ok=True)
    parent=root/(datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'-'+uuid.uuid4().hex)
    parent.mkdir(exist_ok=False)
    return parent/'rapi'

def validate_log_path(path,seconds):
    path=Path(path).absolute();root=LOG_ROOT.absolute();parent=path.parent
    if seconds!=60 or path.name!='rapi' or parent.parent!=root or not re.fullmatch(r'[0-9]{8}T[0-9]{6}Z-[a-f0-9]{32}',parent.name):raise ValueError('log-opt-in-path')
    if root.resolve()!=root or parent.resolve()!=parent or not parent.is_dir() or any(parent.iterdir()):raise ValueError('log-directory-not-fresh')
    return path

def child_environment(aux_connection_log):
    # Ordinary inherited process environment, without any inherited/sticky AUX flag.
    # Never emit values; Test credentials are never added to this mapping.
    env={key:value for key,value in os.environ.items() if key.upper()!=AUX_ENV}
    if aux_connection_log:env[AUX_ENV]='yes'
    return env

def run(text,user,password,seconds,popen=subprocess.Popen,clock=time.monotonic,sdk_log_path=None,aux_connection_log=False):
    process=None;cleanup=False;reason=None;logged_in=False;started=clock();last_heartbeat=started;stop_at=None
    login_started_at=None
    reader_thread=None;exited=False;code=None;result=2;pipe_fault=False
    diagnostic={'cleanup':'unverified'}
    def send(data):
        nonlocal pipe_fault
        try:bounded_write(process,data)
        except BaseException:pipe_fault=True;raise
    try:
        if aux_connection_log and sdk_log_path is None:raise ValueError('aux-log-requires-local-log')
        if sdk_log_path is not None:sdk_log_path=validate_log_path(sdk_log_path,seconds)
        process=popen([str(BIN/'TradeDesk.RithmicConformance.exe'),'--stdio'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,bufsize=0,cwd=ROOT,env=child_environment(aux_connection_log))
        request={'v':1,'authorize':'test-ts-idle-foreground-confirmed','config':text,'user':user,'password':password,'seconds':seconds}
        if sdk_log_path is not None:request.update(authorize='test-ts-idle-local-log-foreground-confirmed',sdkLogPath=str(sdk_log_path))
        if aux_connection_log:request.update(authorize='test-ts-idle-aux-local-log-foreground-confirmed',auxConnectionLog=True)
        try:send((json.dumps(request)+'\n').encode())
        finally:request.clear();user=password=None
        messages=queue.Queue(64);reader_thread=threading.Thread(target=reader,args=(process.stdout,messages),daemon=True);reader_thread.start()
        while True:
            try:
                now=clock()
                if stop_at is None and (now-started>seconds+65 or (not logged_in and (now-started>=55 or (login_started_at is not None and now-login_started_at>=20)))):
                    reason='supervisor-deadline';stop_at=now;send(b'STOP\n')
                if stop_at is not None and now-stop_at>12:break
                if now-last_heartbeat>=1 and stop_at is None:send(b'HEARTBEAT\n');last_heartbeat=now
                try:kind,value=messages.get(timeout=.2)
                except queue.Empty:
                    if process.poll() is not None:break
                    continue
                if kind in ('diagnostic','transport'):print('Conformance diagnostic: '+value,flush=True)
                elif kind=='state':
                    if value=='test-ts-login-complete' and stop_at is not None:
                        print('Conformance: late-login-status-refused',flush=True);continue
                    print('Conformance: '+value,flush=True)
                    if value=='test-ts-login-starting' and login_started_at is None:login_started_at=now
                    if value=='test-ts-login-complete':logged_in=True
                    if value=='cleanup-returned':cleanup=True
                else:
                    if kind=='error':reason='status-contract';send(b'STOP\n')
                    break
            except KeyboardInterrupt:
                if stop_at is None:reason='operator-stop';stop_at=clock();send(b'STOP\n')
        try:code=process.wait(timeout=12)
        except subprocess.TimeoutExpired:kill_owned_child(process);code=process.wait(timeout=5);reason='forced-termination';cleanup=False
        exited=True
        print('Conformance local exit: %s; SDK cleanup: %s'%(code,'returned' if cleanup else 'unverified'))
        result=0 if code==0 and cleanup and logged_in and reason in (None,'operator-stop') else 2
    except (Exception,KeyboardInterrupt):
        print('Conformance failed locally; details withheld; provider logout unverified.')
        result=2
    finally:
        user=password=None
        if process is not None:
            # Independent fault/cleanup timer, even if STOP, wait or pipe cleanup
            # fails. Never discover/terminate another process by PID/name.
            guard=threading.Timer(12,kill_owned_child,args=(process,));guard.daemon=True;guard.start()
            try:
                if not exited:
                    if pipe_fault:kill_owned_child(process)
                    elif process.poll() is None:
                        try:bounded_write(process,b'STOP\n',timeout=min(IO_TIMEOUT,2))
                        except (Exception,KeyboardInterrupt):kill_owned_child(process)
                    try:code=process.wait(timeout=10);exited=True
                    except (Exception,KeyboardInterrupt):
                        kill_owned_child(process)
                        try:code=process.wait(timeout=5);exited=True
                        except (Exception,KeyboardInterrupt):pass
                # Raw FileIO/BytesIO only; buffered/fake close may flush/hang.
                pipes_closed=close_owned_pipes(process,diagnostic)
                if reader_thread is not None:reader_thread.join(timeout=READER_JOIN_TIMEOUT)
                reader_done=reader_thread is None or not reader_thread.is_alive()
                if exited and pipes_closed and reader_done:diagnostic['cleanup']='child-exited-and-pipes-closed'
                else:result=2
            finally:guard.cancel();guard.join(timeout=.2)
            print('Conformance local cleanup: '+diagnostic['cleanup'])
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=['plan','start']);parser.add_argument('--seconds',type=int,required=True)
    parser.add_argument('--config',type=Path,default=CONFIG)
    parser.add_argument('--local-sdk-log',action='store_true',help='Explicit sensitive local SDK file capture, one60-second attempt only')
    parser.add_argument('--aux-connection-log',action='store_true',help='Explicit child-only sensitive auxiliary log; requires --local-sdk-log')
    args=parser.parse_args()
    if not 60<=args.seconds<=3600:parser.error('--seconds must be 60..3600')
    if args.local_sdk_log and args.seconds!=60:parser.error('--local-sdk-log requires --seconds 60')
    if args.aux_connection_log and not args.local_sdk_log:parser.error('--aux-connection-log requires --local-sdk-log')
    if args.action=='start':
        print('Retired entrypoint: Rithmic rebuild Phase2 is offline only. See RUNBOOK#rithmic-baseline-phase2. No credentials or provider startup.')
        return 2
    text,values=configuration(args.config);disclose(values,args.seconds,args.local_sdk_log,args.aux_connection_log)
    if args.action=='plan':return 0
    if not sys.stdin.isatty() or not sys.stdout.isatty():raise ValueError('foreground-required')
    if hashlib.sha256((BIN/'rapiplus.dll').read_bytes()).hexdigest().upper()!=SDK_HASH:raise ValueError('sdk-hash')
    if input('Review complete and Test agreements personally completed? Type TEST TS IDLE to authorize this finite login: ')!='TEST TS IDLE':return 2
    log_path=None
    if args.local_sdk_log:
        if input('SDK files may contain credentials/account details and remain locally. Type LOCAL SDK LOG to opt in to this one capture: ')!='LOCAL SDK LOG':return 2
        if args.aux_connection_log and input('Additional sensitive connection-detail files remain locally. Type AUX CONNECTION LOG to authorize this one auxiliary capture: ')!='AUX CONNECTION LOG':return 2
        log_path=reserve_log_path();print('Local sensitive SDK log basename: '+str(log_path))
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        user=getpass.getpass('Test username (hidden): ');password=getpass.getpass('Test password (hidden): ')
    if not 1<=len(user)<=256 or not 1<=len(password)<=256:raise ValueError('credential-size')
    if log_path is not None:return run(text,user,password,args.seconds,sdk_log_path=log_path,aux_connection_log=args.aux_connection_log)
    return run(text,user,password,args.seconds)

if __name__=='__main__':
    try:sys.exit(main())
    except Exception:print('Conformance preparation refused; details withheld.');sys.exit(2)
