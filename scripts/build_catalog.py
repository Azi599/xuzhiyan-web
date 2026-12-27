"""Refresh the portable index metadata from an approved public release only."""
from pathlib import Path
import argparse, gzip, hashlib, json, sqlite3
from contextlib import closing

ROOT=Path(__file__).resolve().parents[1]
# Update these pins only when the public release has been independently reviewed.
PINS={
    "graph.json.gz":"c2d17a3bda15e2ff2e2fca123a3096ca4a2a1866df8e231c9d751e9b8bdb40be",
    "indices/source_map.json":"ee63c6c0cbc4b42f35feeb3a700419f54b4567c47ca040f46937ef9d4eb99b2b",
    "public.json.gz":"5074d646fae7dd1e1696350629ab7b39858ec3b3a8d96d60f4c3b3194d604624",
}
EDITION="0749c2b94a54cede858047c6a3311da82a35209b4438e87fe50295120f91386f"
def sha(b):return hashlib.sha256(b).hexdigest()
def check(ok):
    if not ok: raise ValueError("Public release metadata mismatch")
def build(folder, db):
    assets={}
    for key,pin in PINS.items():
        value=(folder/key).read_bytes()
        check(sha(value)==pin)
        assets[key]=json.loads(gzip.decompress(value) if key.endswith(".gz") else value)
    check(sha(db.read_bytes())==EDITION)
    with closing(sqlite3.connect(db.resolve().as_uri()+"?mode=ro&immutable=1",uri=True))as conn:
        conn.row_factory=sqlite3.Row
        conn.execute('PRAGMA query_only=ON')
        claims=[dict(row)for row in conn.execute('select id,label,statement,category,sub,method,scope,counter from claim order by id')]
    check(len(claims)==43)
    gd=json.loads((ROOT/'graph_data.js').read_text('utf8').split('=',1)[1].strip().rstrip(';'))
    graph=assets["graph.json.gz"]
    public=assets["public.json.gz"]
    lookup=assets['indices/source_map.json']
    table={}
    for row,node in zip(gd['nodes'],graph['nodes'],strict=True):
        article=node.get('source')
        check(row[0]==node['id'] and row[3]==node['uses'] and row[4]==node['reach'])
        if node['type']=='文章' or article:
            meta=lookup.get(article,{})
            doc=meta.get('doc','')
            check(doc.startswith('answers_') and doc in public and meta['sha256']==sha(public[doc]['text'].encode('utf8')))
        domain=node.get('scene') or node.get('situ') or ''
        while domain in graph['tree'] and graph['tree'][domain]['depth']>1:
            domain=graph['tree'][domain]['parent']
        if domain not in graph['domains']:domain=''
        check(row[0]not in table and 'articles_sw_' not in row[0]+row[8])
        # The catalog only adds visibility/shape to the already published graph.
        # It does not copy article bodies or unexported node text.
        table[row[0]]=[domain,row[3],row[4]]
    check(len(table)==5043 and set(gd['claims'])<=table.keys())
    return dict(schema=1,edition=EDITION[:16],publicNodes=table,claims=claims)
if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('data',type=Path)
    parser.add_argument('public_db',type=Path)
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    raw=json.dumps(build(args.data,args.public_db),ensure_ascii=False,separators=(',',':')).encode()
    dest=ROOT/'server/graph_catalog.json'
    if args.check:check(dest.read_bytes()==raw)
    else:
        temp=dest.with_suffix('.json.new')
        temp.write_bytes(raw)
        temp.replace(dest)
    print('OK',len(raw),sha(raw))
