import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from engine.schwab_capture import CaptureStore,reopen_export,prepare,manual_owner
from engine.schwab_rest import SafeFailure

START=1790964000;END=START+180

def results():
    output=[]
    for symbol in ('QQQ','SPY'):
        for operation in ('quote','history','options'):
            rows=[]
            for time in ([START-60,START,START+120,END] if operation=='history' else [START]):
                row={'instrument':symbol,'kind':{'history':'bar_open','quote':'quote','options':'options_snapshot'}[operation],
                    'source_time':time,'receipt_time':END+100,'source_context':{'finality':'unverified'}}
                if operation=='history':row.update(bar_start=time,bar_end=time+60,open=10,high=13,low=9,close=12,volume=7)
                elif operation=='quote':row['price']=12
                else:row.update(spot=12,contracts=[],oiEffectiveDate='unknown')
                rows.append(row)
            output.append({'symbol':symbol,'operation':operation,'httpStatus':200,'receiptTime':END+100,'rows':rows})
    return output

class CaptureTests(unittest.TestCase):
    def test_durable_reopen_exact_values_and_exclusions(self):
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'store.sqlite';store=CaptureStore(path)
            capture_id=store.save(results(),START,END);store.close()
            report=reopen_export(path,Path(temp)/'datasets',capture_id)
            self.assertEqual(report['excludedOutsideWindow'],{'QQQ':2,'SPY':2})
            dataset=json.loads((Path(temp)/'datasets'/(report['datasets'][0]+'.json')).read_text())
            self.assertEqual(dataset['instrument'],'QQQ');self.assertEqual(dataset['contract'],'QQQ')
            self.assertEqual(dataset['bars'][0]['close'],12);self.assertEqual(dataset['bars'][0]['volume'],7)
            self.assertEqual(len(dataset['bars']),2)
            self.assertEqual(dataset['bars'][0]['availableTime'],END+100)
            self.assertEqual(dataset['bars'][0]['finality'],'unverified REST observation')
            self.assertNotIn('options',dataset)
    def test_idempotency_and_transaction_retry(self):
        with tempfile.TemporaryDirectory() as temp:
            store=CaptureStore(Path(temp)/'store.sqlite')
            try:
                with self.assertRaises(SafeFailure):store.save(results(),START,END,fail=True)
                self.assertEqual(store.db.execute('SELECT count(*) FROM captures').fetchone()[0],0)
                self.assertEqual(store.db.execute('SELECT count(*) FROM latest').fetchone()[0],0)
                first=store.save(results(),START,END)
                self.assertEqual(first,store.save(results(),START,END))
                repeat=results()
                for response in repeat:
                    response['receiptTime']+=10
                    for r in response['rows']:r['receipt_time']+=10
                self.assertEqual(first,store.save(repeat,START,END))
                self.assertEqual(store.db.execute('SELECT count(*) FROM captures').fetchone()[0],1)
                self.assertEqual(store.db.execute('SELECT count(*) FROM latest').fetchone()[0],4)
            finally:store.close()
    def test_incomplete_wrong_instrument_and_finality_refused(self):
        for mutate in [lambda r:r.pop(),lambda r:r[0]['rows'][0].update(instrument='NQ'),lambda r:r[1]['rows'][0].update(kind='bar_final')]:
            data=results();mutate(data)
            with self.assertRaises(SafeFailure):prepare(data,START,END)
    def test_export_only_has_no_auth_or_network_dependency(self):
        import importlib.util,sys,types,io,contextlib
        from unittest.mock import patch
        root=Path(__file__).resolve().parents[1]
        spec=importlib.util.spec_from_file_location('capture_cli',root/'scripts/capture_schwab.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        with tempfile.TemporaryDirectory() as temp:
            directory=Path(temp);store=CaptureStore(directory/'captures.sqlite')
            store.save(results(),START,END);store.close()
            def forbidden(*args,**kwargs):self.fail('export-only touched auth/network')
            with patch.object(module,'RUNTIME',directory),patch.dict(sys.modules,{'keyring':types.SimpleNamespace(get_password=forbidden)}),patch('socket.socket',side_effect=forbidden),patch.object(sys,'argv',['capture','--export-only']),contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(module.main(),0)
    def test_old_retry_and_older_new_receipt_never_regress_latest(self):
        import copy
        with tempfile.TemporaryDirectory() as temp:
            store=CaptureStore(Path(temp)/'store.sqlite')
            try:
                a=results();a_id=store.save(a,START,END)
                b=copy.deepcopy(a)
                for response in b:
                    response['receiptTime']+=100
                    for row in response['rows']:
                        row['receipt_time']+=100
                        if response['operation']=='quote':row['price']=110
                b_id=store.save(b,START,END)
                self.assertNotEqual(a_id,b_id)
                store.save(a,START,END)
                latest_id,body=store.db.execute("SELECT capture_id,body FROM latest WHERE key='QQQ:quote'").fetchone()
                self.assertEqual(latest_id,b_id);self.assertEqual(json.loads(body)['rows'][0]['price'],110)
                delayed=copy.deepcopy(a)
                for response in delayed:
                    for row in response['rows']:
                        if response['operation']=='quote':row['price']=99
                store.save(delayed,START,END)
                self.assertEqual(store.db.execute("SELECT capture_id FROM latest WHERE key='QQQ:quote'").fetchone()[0],b_id)
            finally:store.close()
    def test_tampered_archive_refuses_export_and_existing_identity_retry(self):
        from engine.schwab_capture import canonical
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'store.sqlite';store=CaptureStore(path)
            try:
                data=results();capture_id=store.save(data,START,END)
                altered=json.loads(store.db.execute('SELECT body FROM captures WHERE id=?',(capture_id,)).fetchone()[0])
                history=next(r for r in altered['results'] if r['operation']=='history')
                history['rows'][0].update(open=999,high=1000,low=998,close=999)
                with store.db:store.db.execute('UPDATE captures SET body=? WHERE id=?',(canonical(altered),capture_id))
                with self.assertRaises(SafeFailure):reopen_export(path,Path(temp)/'exports',capture_id)
                self.assertFalse((Path(temp)/'exports').exists())
                with self.assertRaises(SafeFailure):store.save(data,START,END)
            finally:store.close()
    def test_receipt_only_quote_retry_keeps_identity_and_original_lineage(self):
        import copy
        data=results()
        for response in data:
            if response['operation']=='quote':
                response['rows'][0]['source_time']=response['receiptTime']
                response['rows'][0]['source_context'].update(timeBasis='receipt',quoteTime=None,tradeTime=None)
        later=copy.deepcopy(data)
        for response in later:
            response['receiptTime']+=100
            for row in response['rows']:
                row['receipt_time']+=100
                if response['operation']=='quote':row['source_time']=response['receiptTime']
        self.assertEqual(prepare(data,START,END)[0],prepare(later,START,END)[0])
        with tempfile.TemporaryDirectory() as temp:
            store=CaptureStore(Path(temp)/'store.sqlite')
            try:
                capture_id=store.save(data,START,END)
                self.assertEqual(store.save(later,START,END),capture_id)
                self.assertEqual(store.db.execute('SELECT count(*) FROM captures').fetchone()[0],1)
                latest=json.loads(store.db.execute("SELECT body FROM latest WHERE key='QQQ:quote'").fetchone()[0])
                self.assertEqual(latest['receiptTime'],data[0]['receiptTime'])
            finally:store.close()
    def test_hash_consistent_but_semantically_invalid_archive_refused(self):
        import hashlib
        from engine.schwab_capture import canonical,identity
        with tempfile.TemporaryDirectory() as temp:
            path=Path(temp)/'store.sqlite';store=CaptureStore(path)
            try:
                capture_id=store.save(results(),START,END)
                altered=json.loads(store.db.execute('SELECT body FROM captures WHERE id=?',(capture_id,)).fetchone()[0])
                next(r for r in altered['results'] if r['operation']=='history')['rows'][0]['bar_end']=END+100
                changed_id=hashlib.sha256(canonical(identity(altered)).encode()).hexdigest()
                with store.db:store.db.execute('UPDATE captures SET id=?,body=? WHERE id=?',(changed_id,canonical(altered),capture_id))
                with self.assertRaises(SafeFailure):reopen_export(path,Path(temp)/'exports',changed_id)
            finally:store.close()
    def test_window_and_store_caps(self):
        for a,b in [(END,START),(0,float('nan')),(0,5*86400)]:
            with self.assertRaises(SafeFailure):prepare(results(),a,b)
        with tempfile.TemporaryDirectory() as temp:
            store=CaptureStore(Path(temp)/'store.sqlite')
            try:
                for n in range(16):store.save(results(),START-n,END)
                with self.assertRaises(SafeFailure):store.save(results(),START-17,END)
                self.assertEqual(store.db.execute('SELECT count(*) FROM captures').fetchone()[0],16)
            finally:store.close()
    def test_provider_owner_released_after_failure(self):
        with tempfile.TemporaryDirectory() as temp:
            with manual_owner(temp):
                with self.assertRaises(SafeFailure):
                    with manual_owner(temp):pass
            with manual_owner(temp):pass

if __name__=='__main__':unittest.main()
