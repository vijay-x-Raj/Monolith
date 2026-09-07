import sqlite3
import os

conn = sqlite3.connect('monolith.db')
cur = conn.cursor()

tables = cur.execute("SELECT name FROM sqlite_master WHERE type='table'").fetchall()
print('Tables:', tables)

try:
    docs = cur.execute('SELECT COUNT(*) FROM documents').fetchone()
    print('Total Docs:', docs[0])
    
    statuses = cur.execute('SELECT status, COUNT(*) FROM documents GROUP BY status').fetchall()
    print('By status:', statuses)
    
    sample = cur.execute('SELECT id, name, status, pipeline_step, word_count FROM documents LIMIT 5').fetchall()
    for row in sample:
        print(f'  Doc: id={row[0]}, name={row[1]}, status={row[2]}, step={row[3]}, words={row[4]}')
except Exception as e:
    print('Documents error:', e)

try:
    ws = cur.execute('SELECT COUNT(*) FROM workspaces').fetchone()
    print('Workspaces:', ws[0])
    
    ws_sample = cur.execute('SELECT id, name, active FROM workspaces').fetchall()
    for row in ws_sample:
        print(f'  WS: id={row[0]}, name={row[1]}, active={row[2]}')
except Exception as e:
    print('Workspaces error:', e)

try:
    ents = cur.execute('SELECT COUNT(*) FROM entities').fetchone()
    print('Entities:', ents[0])
    
    ent_types = cur.execute('SELECT type, COUNT(*) FROM entities GROUP BY type').fetchall()
    print('Entity types:', ent_types)
except Exception as e:
    print('Entities error:', e)

conn.close()
