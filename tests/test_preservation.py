import unittest,tempfile,sqlite3
from pathlib import Path
from engine.preservation import hashfile,ro,schemas,table_counts,stored,verify,restore,persist,safe_json,scan_market_object
class PreservationTests(unittest.TestCase):
 def test_readonly_wal_snapshot_counts_and_restore(self):
  with tempfile.TemporaryDirectory() as p:
   root=Path(p);source=root/'source.sqlite';writer=sqlite3.connect(source);writer.execute('PRAGMA journal_mode=WAL');writer.execute('CREATE TABLE bars(time INTEGER,price REAL)');writer.execute('INSERT INTO bars VALUES(60,10.25)');writer.commit();before=(hashfile(source),hashfile(Path(str(source)+'-wal')))
   c=ro(source);c.execute('BEGIN');self.assertEqual(table_counts(c,schemas(c)),{'bars':1});snap=root/'snapshot.sqlite';d=sqlite3.connect(snap);c.backup(d);d.execute('PRAGMA journal_mode=DELETE');d.close();c.rollback();c.close();self.assertEqual(before,(hashfile(source),hashfile(Path(str(source)+'-wal'))))
   out=root/'archive';out.mkdir();a=stored(out,snap,'sqlite');b=stored(out,snap,'sqlite');self.assertEqual(a,b);persist(out/'manifest.json',dict(entries=[dict(repo='test',sourcePath='bars',tables={'bars':1},**a)],excluded=[]));self.assertEqual(verify(out)['uniqueObjects'],1)
   dest=root/'restore.sqlite';restore(out,'test:bars',dest);restored=ro(dest);self.assertEqual(restored.execute('SELECT time,price FROM bars').fetchall(),[(60,10.25)]);restored.close();writer.close()
 def test_credential_keys_and_schemas_refused(self):
  with self.assertRaises(ValueError):safe_json({'nested':{'access_token':'synthetic'}})
  c=sqlite3.connect(':memory:');c.execute('CREATE TABLE credential(password TEXT)')
  with self.assertRaises(ValueError):schemas(c)
  c.close()
 def test_tamper_and_overwrite_refused(self):
  with tempfile.TemporaryDirectory() as p:
   root=Path(p);source=root/'data';source.write_bytes(b'owned');out=root/'archive';out.mkdir();a=stored(out,source,'raw');persist(out/'manifest.json',dict(entries=[dict(repo='test',sourcePath='data',**a)],excluded=[]));dest=root/'restore';dest.write_bytes(b'keep')
   with self.assertRaises(ValueError):restore(out,'test:data',dest)
   (out/a['object']).write_bytes(b'wrong')
   with self.assertRaises(ValueError):verify(out)

 def test_nested_serialized_credentials_refused(self):
  with tempfile.TemporaryDirectory() as p:
   f=Path(p)/'data';f.write_bytes(b'{"nested":{"refreshToken":"synthetic"}}')
   with self.assertRaises(ValueError):scan_market_object(f)
   with self.assertRaises(ValueError):safe_json({'refreshToken':'synthetic'})

 def test_restore_refuses_manifest_path_escape_before_read(self):
  with tempfile.TemporaryDirectory() as p:
   root=Path(p);source=root/'outside';source.write_bytes(b'synthetic outside');out=root/'archive';out.mkdir();a=stored(out,source,'raw');a['object']='../outside';persist(out/'manifest.json',dict(entries=[dict(repo='test',sourcePath='data',**a)],excluded=[]))
   with self.assertRaisesRegex(ValueError,'object escaped'):restore(out,'test:data',root/'restored')
   self.assertFalse((root/'restored').exists())
