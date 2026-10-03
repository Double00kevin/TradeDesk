"""One manual six-call capture or read-only re-export; no refresh/daemon."""
import argparse,json,sys
from pathlib import Path
from datetime import datetime,timezone,timedelta
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine.schwab_auth import NEW_SERVICE,TOKEN_ENTRY
from engine.schwab_oauth import windows_store
from engine.schwab_rest import MarketDataRest,SafeFailure,failure_category
from engine.schwab_capture import CaptureStore,reopen_export,manual_owner
ROOT=Path(__file__).resolve().parents[1];RUNTIME=ROOT/'runtime/schwab'

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--export-only',action='store_true');args=parser.parse_args()
    try:
        if args.export_only:report=reopen_export(RUNTIME/'captures.sqlite',RUNTIME/'datasets')
        else:
            with manual_owner(ROOT/'runtime/phase4/ownership'):
                credential_store=windows_store()
                stored=json.loads(credential_store.get_password(NEW_SERVICE,TOKEN_ENTRY) or '{}')
                if not stored or datetime.fromisoformat(stored['expires_at'])<=datetime.now(timezone.utc)+timedelta(seconds=60):raise SafeFailure('auth')
                client=MarketDataRest(stored['access_token']);end=datetime.now(timezone.utc).timestamp();start=end-2*86400;results=[]
                for symbol in ('QQQ','SPY'):
                    for operation in ('quote','history','options'):
                        result=client.request(operation,symbol,start=start,end=end);results.append({**result,'symbol':symbol,'operation':operation})
                store=CaptureStore(RUNTIME/'captures.sqlite')
                try:capture_id=store.save(results,start,end)
                finally:store.close()
                report=reopen_export(RUNTIME/'captures.sqlite',RUNTIME/'datasets',capture_id)
        print(json.dumps({'status':'passed',**report}));return 0
    except Exception as error:
        print(json.dumps({'status':'blocked','failureCategory':failure_category(error),'message':'operation stopped; committed store may require re-export; no auth write or retry'}));return 2
if __name__=='__main__':sys.exit(main())
