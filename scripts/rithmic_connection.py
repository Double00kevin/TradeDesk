"""Manual shared-host foreground owner. plan is SDK/credential-free; start is user-operated.
No import-time execution, credential persistence, direct-provider fallback or scheduler.
"""
import argparse, getpass, hashlib, io, json, os, queue, subprocess, sys, threading, time
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.rithmic_live import Capture, MAX_FRAME, CONTRACTS

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT/'runtime/rithmic-live'
SDK_HASH = 'CE3E9A454366A96276F01AAC4438080CD3BB628E35EE858557A0230412E7D770'
KEYS = {'Exchange','Symbol','DomainName','DmnSrvrAddr','LicSrvrAddr','LocBrokAddr','LoggerAddr','ConfigurationSource'}
preparation_stage='arguments'
FAILURE_CODES={'frame-limit','frame-contract','payload-contract','invalid-number','dbo-fields','unknown-order-size','dbo-update-type','book-cap','bar-cap','snapshot-cap','ipc-order-gap','unexpected-epoch','ipc-reader-failed','startup-timeout','shutdown-timeout','durable-write-failed','committed-checkpoint-mismatch','history-conflict','image-after-terminal','dbo-before-rebuild','book-terminal-unmatched'}

def failure_category(error):
    # Never print arbitrary exception messages, paths, stderr or request contents.
    if isinstance(error,BrokenPipeError):return 'pipe-closed'
    if isinstance(error,PermissionError):return 'local-permission'
    if isinstance(error,subprocess.TimeoutExpired):return 'child-timeout'
    if isinstance(error,OSError):return 'local-io'
    if type(error) in (ValueError,RuntimeError) and len(error.args)==1 and isinstance(error.args[0],str) and error.args[0] in FAILURE_CODES:return error.args[0]
    return 'local-unclassified'

def public_config(path):
    if path.stat().st_size > 16384: raise ValueError('config-size')
    text=path.read_text(encoding='utf-8-sig'); values={}
    for raw in text.splitlines():
        line=raw.strip()
        if not line or line.startswith('#'): continue
        key, sep, value=line.partition('='); key=key.strip(); value=value.strip()
        if not sep or key not in KEYS or key in values or not value or 'TODO' in value or len(value)>2048 or any(ord(c)<32 for c in value): raise ValueError('public-config')
        values[key]=value
    if set(values)!=KEYS or values['Exchange']!='CME' or values['Symbol'] not in CONTRACTS: raise ValueError('public-config')
    import re
    for key in ('DmnSrvrAddr','LicSrvrAddr','LocBrokAddr','LoggerAddr'):
        for endpoint in values[key].split('~'):
            match=re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]*:([0-9]{1,5})',endpoint)
            if not match or not 1<=int(match[1])<=65535: raise ValueError('public-endpoint')
    return text,values

def disclosure(values,end):
    from datetime import datetime,timezone
    print('kehi:TradeDesk.RithmicBridge / 0.1.0; .NET Framework4.7.2 AnyCPU; SDK13.7.0.0')
    print('Conformance request received; prefix prepared, approval pending. This is the existing shared-host recorder, not a verified Rithmic Test conformance session.')
    print('CME NQZ6 + ESZ6; MD127.0.0.1:3010, IH127.0.0.1:3012, encoding4; TS/PnL/repository omitted')
    print('History: fixed ten-minute UTC window [%s,%s), endpoint inclusion/finality unverified.'%(datetime.fromtimestamp(end-600,timezone.utc).isoformat(),datetime.fromtimestamp(end,timezone.utc).isoformat()))
    print('Transient reconnect refreshes the bounded ten-minute window; longer gaps remain unresolved.')
    for key in ('ConfigurationSource','DomainName','DmnSrvrAddr','LicSrvrAddr','LocBrokAddr','LoggerAddr'): print(key+': '+values[key])
    print('Constructor administrative/license/logger IO may occur; no direct data fallback. No license/conformance approval asserted.')
    print('Manual owner; foreground credentials in memory/pipes only. SDK may retain strings/log internally; no zeroization guarantee.')
    print('Bounded reconnect: at most2 transient restarts; terminal/login/admin failures stop. No account/order operations.')
    print('Runtime: '+str(RUNTIME)+';2million event cap; no deletion;4096 IPC frames,100000 orders/contract,10000 bars/contract.')

def read_frames(stream, target):
    try:
        while True:
            line=stream.readline(MAX_FRAME+2)
            if not line: target.put(('eof',None),timeout=2);return
            if len(line)>MAX_FRAME+1 or not line.endswith(b'\n'): raise ValueError('frame-limit')
            target.put(('frame',json.loads(line)),timeout=2)
    except Exception:
        try: target.put(('error',None),timeout=2)
        except queue.Full: pass

def stop_requested(capture):
    path=capture.root/'stop.json'
    try:
        if path.stat().st_size>512: return False
        value=json.loads(path.read_text(encoding='utf-8'))
        return set(value)=={'v','ownerToken'} and value['v']==1 and value['ownerToken']==capture.token
    except (OSError,ValueError):return False

def close_owned_pipes(process, diagnostic):
    # Real Popen uses bufsize=0: FileIO.close never flushes buffered writes.
    # Do not invoke arbitrary buffered/fake close implementations during cleanup.
    closed=True
    for stream in (process.stdin,process.stdout):
        if type(stream) not in (io.FileIO,io.BytesIO):
            diagnostic['pipeClose']='buffered-close-skipped';closed=False;continue
        try:stream.close()
        except Exception:diagnostic['pipeClose']='incomplete';closed=False
    return closed

def kill_owned_child(process):
    # Exact Popen handle only; never find/stop a process by PID/name.
    try:
        if process.poll() is None:process.kill()
    except Exception:pass

def write_all(stream, data):
    # Unbuffered FileIO may write only part of a frame.
    pending=memoryview(data)
    while pending:
        written=stream.write(pending)
        if not written:raise BrokenPipeError()
        pending=pending[written:]

def write_control(process, data, *, timeout=10):
    guard=threading.Timer(timeout,kill_owned_child,args=(process,));guard.daemon=True;guard.start()
    try:write_all(process.stdin,data);process.stdin.flush()
    finally:guard.cancel();guard.join(timeout=1)

def run(capture, config, user, password, executable, *, launch=subprocess.Popen, retry_limit=2):
    """Only caller --start hands credentials to this function; tests inject fake process IO."""
    attempts=0; process=None; startup_guard=None;reader=None
    diagnostic={'stage':'ownership','category':None,'childLaunched':False,'childExit':None,'cleanup':'unverified'}
    capture.diagnostic=diagnostic
    next_epoch=max(capture.projection.epoch,0)+1
    try:
        capture.acquire();diagnostic['stage']='initial-publication';capture.publish('connecting','manual-start')
        while True:
            frames=queue.Queue(maxsize=4096)
            # Every child attempt has its own resource/exit truth. A successful
            # prior child cleanup must never label an active or failing successor.
            diagnostic.update(childLaunched=False,childExit=None,cleanup='unverified')
            diagnostic.pop('pipeClose',None)
            reader=None
            diagnostic['stage']='child-launch'
            process=launch([str(executable),'--stdio'],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                cwd=executable.parent,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0),bufsize=0)
            diagnostic['childLaunched']=True;diagnostic['stage']='initial-private-pipe'
            def expire_startup(owned=process):
                # An independent owned-handle watchdog also bounds a blocked initial
                # pipe write. Never look up/kill an unrelated process by name/PID.
                if owned.poll() is None:owned.kill()
            startup_guard=threading.Timer(65,expire_startup);startup_guard.daemon=True;startup_guard.start()
            request={'v':1,'authorize':'foreground-confirmed','config':config,'user':user,'password':password,'epoch':next_epoch,'end':capture.projection.history_end}
            write_all(process.stdin,(json.dumps(request,separators=(',',':'))+'\n').encode());process.stdin.flush();request.clear()
            reader=threading.Thread(target=read_frames,args=(process.stdout,frames),daemon=True);reader.start()
            last_beat=0; last_publish=0; stage_started=time.monotonic(); stopping=False; stop_at=None; eof=False; startup_complete=False
            while not eof:
                diagnostic['stage']='control-pipe'
                now=time.monotonic()
                if stop_requested(capture) and not stopping:
                    write_control(process,b'STOP\n');stopping=True;stop_at=now
                if now-last_beat>=1 and not stopping:
                    write_control(process,b'HEARTBEAT\n');last_beat=now
                if stopping and now-stop_at>15: raise RuntimeError('shutdown-timeout')
                if not startup_complete and now-stage_started>65 and not stopping: raise RuntimeError('startup-timeout')
                try: kind,value=frames.get(timeout=.1)
                except queue.Empty:
                    if not reader.is_alive() and process.poll() is not None: eof=True
                else:
                    if kind=='error': raise RuntimeError('ipc-reader-failed')
                    if kind=='eof': eof=True
                    else:
                        batch=[value]
                        while len(batch)<128:
                            try:more_kind,more_value=frames.get_nowait()
                            except queue.Empty:break
                            if more_kind=='error':raise RuntimeError('ipc-reader-failed')
                            if more_kind=='eof':eof=True;break
                            batch.append(more_value)
                        if any(f.get('epoch')!=next_epoch for f in batch):raise ValueError('unexpected-epoch')
                        diagnostic['stage']='frame-validation-and-commit';capture.accept_many(batch)
                        if capture.projection.state=='connected':startup_complete=True;startup_guard.cancel()
                if now-last_publish>=.25:
                    diagnostic['stage']='snapshot-publication'
                    capture.publish();last_publish=now
            diagnostic['stage']='child-exit';code=process.wait(timeout=10);diagnostic['childExit']=code if code in (0,2,4,10) else 'other';startup_guard.cancel()
            # Closing buffered stdin can flush into an already closed child pipe.
            # That cleanup error must never escape or skip Store/ownership release.
            pipes_closed=close_owned_pipes(process,diagnostic)
            reader.join(timeout=2)
            # This field reports local child/pipe cleanup, independently from the
            # SDK callback's top-level cleanup-returned (not confirmed logout).
            if pipes_closed and not reader.is_alive():diagnostic['cleanup']='child-exited-and-pipes-closed'
            process=None
            if code==10 and attempts<retry_limit and not stopping:
                attempts+=1;next_epoch+=1;diagnostic['stage']='reconnect-publication';capture.publish('reconnecting','disconnect')
                capture.projection.history_end=int(time.time())//60*60
                capture.projection.history_start=capture.projection.history_end-600
                until=time.monotonic()+attempts
                while time.monotonic()<until:
                    if stop_requested(capture): diagnostic['stage']='terminal-publication';capture.publish('stopped','operator-stop');return 0
                    time.sleep(.1)
                continue
            diagnostic['stage']='terminal-publication';capture.publish('stopped','operator-stop' if code==0 else 'terminal-or-retry-limit')
            return 0 if code==0 else 2
    except KeyboardInterrupt:
        diagnostic['stage']='terminal-publication'
        try:capture.publish('stopped','operator-stop')
        except Exception:diagnostic['publication']='failed'
        return 2
    except Exception as error:
        # Never disclose exception strings/SDK/stderr/credential-bearing input.
        diagnostic['category']=failure_category(error)
        if capture.owned:
            try:capture.publish('blocked','capture-or-ipc-failure')
            except Exception:diagnostic['publication']='failed'
        return 2
    finally:
        user=None;password=None
        # Fault/Ctrl+C cleanup does not write or flush STOP into a stalled pipe.
        # Graceful UI Stop is handled in the main loop. On faults kill only our
        # child handle, bounded wait, unbuffered close, then always release Store.
        # Independent guard remains armed through handle cleanup and Store close.
        cleanup_guard=threading.Timer(10,kill_owned_child,args=(process,)) if process is not None else None
        if cleanup_guard is not None:cleanup_guard.daemon=True;cleanup_guard.start()
        if startup_guard is not None:startup_guard.cancel()
        if process is not None:
            try:
                if process.poll() is None:diagnostic['cleanup']='forced-child-stop';kill_owned_child(process)
                code=process.wait(timeout=5);diagnostic['childExit']=code if code in (0,2,4,10) else 'other'
            except Exception:
                diagnostic['cleanup']='child-cleanup-incomplete'
            finally:
                pipes_closed=close_owned_pipes(process,diagnostic)
                if reader is not None:reader.join(timeout=2)
                if pipes_closed and (reader is None or not reader.is_alive()) and diagnostic['cleanup']=='unverified':
                    diagnostic['cleanup']='child-exited-and-pipes-closed'
        try:capture.close()
        except Exception:diagnostic['storeClose']='failed'
        finally:
            if cleanup_guard is not None:cleanup_guard.cancel();cleanup_guard.join(timeout=1)
        print('Local diagnostic: '+json.dumps(diagnostic,separators=(',',':')))

def main():
    global preparation_stage
    parser=argparse.ArgumentParser();parser.add_argument('action',choices=['plan','start']);parser.add_argument('--config',type=Path,default=ROOT/'runtime/rithmic-plugin-probe/paper-plugin-candidate.config')
    args=parser.parse_args()
    preparation_stage='public-config';config,values=public_config(args.config)
    end=int(time.time())//60*60;disclosure(values,end)
    if args.action=='plan':return 0
    preparation_stage='binary-readiness';executable=RUNTIME/'bin/TradeDesk.RithmicBridge.exe';sdk=executable.parent/'rapiplus.dll'
    if not executable.is_file() or not sdk.is_file() or hashlib.sha256(sdk.read_bytes()).hexdigest().upper()!=SDK_HASH: raise ValueError('binary-not-ready')
    preparation_stage='foreground-confirmation'
    if not sys.stdin.isatty():raise ValueError('foreground-required')
    if input('Type RUN to start the disclosed shared-host connection: ')!='RUN':return 2
    if time.time()-end>1020: raise ValueError('stale-plan')
    import warnings
    preparation_stage='hidden-credential-input'
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        user=getpass.getpass('Host market-data username (hidden): ');password=getpass.getpass('Host market-data password (hidden): ')
    if not 1<=len(user)<=256 or not 1<=len(password)<=256:raise ValueError('credential-input')
    if time.time()-end>900:raise ValueError('stale-plan')
    preparation_stage='local-store-open';capture=Capture(RUNTIME,end-600,end)
    print('Connecting; watch the workspace Rithmic status. Stop in workspace or Ctrl+C here.')
    preparation_stage='capture-run';result=run(capture,config,user,password,executable)
    preparation_stage='terminal-summary'
    summary=capture.projection.snapshot()
    print('Stopped: '+summary['state']+'; reason: '+str(summary['terminalReason'] or summary['reason'])+'; committed checkpoint: '+str(summary['sequence'])+'; cleanup: '+summary['cleanup'])
    print('History: '+json.dumps(summary['history'])+'; observed depth states: '+json.dumps({s:b['state'] for s,b in summary['books'].items()}))
    print('Recorded observations retained; finality/full-session/depth completeness unverified.')
    return result

if __name__=='__main__':
    try:sys.exit(main())
    except KeyboardInterrupt:print('Cancelled before connection start.');sys.exit(2)
    except Exception as error:
        print('Connection stopped/refused; local stage: '+preparation_stage+'; category: '+failure_category(error)+'. Details withheld; SDK activity is not excluded after capture-run.')
        sys.exit(2)
