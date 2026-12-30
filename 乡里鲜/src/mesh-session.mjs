import {createHash} from 'node:crypto'
// Only opaque token digests cross process boundaries. Never accept a digest as a login credential.
export function sharedSessions(db,domain){
  if(!db)return new Map()
  db.exec('CREATE TABLE IF NOT EXISTS mesh_sessions (scope TEXT, digest TEXT, body TEXT NOT NULL, PRIMARY KEY(scope,digest))')
  const hash=k=>createHash('sha256').update(String(k)).digest('hex')
  const get=db.prepare('SELECT body FROM mesh_sessions WHERE scope=? AND digest=?')
  const put=db.prepare('INSERT OR REPLACE INTO mesh_sessions VALUES (?,?,?)')
  const remove=db.prepare('DELETE FROM mesh_sessions WHERE scope=? AND digest=?')
  const scan=db.prepare('SELECT digest,body FROM mesh_sessions WHERE scope=?')
  const count=db.prepare('SELECT count(*) AS n FROM mesh_sessions WHERE scope=?')
  return {
    get(k){const row=k&&get.get(domain,hash(k));if(row)return JSON.parse(row.body)},
    set(k,s){put.run(domain,hash(k),JSON.stringify(s))},
    delete(k){if(k)remove.run(domain,hash(k))},
    get size(){return count.get(domain).n},
    purge(fn){for(const r of scan.all(domain))if(fn(JSON.parse(r.body)))remove.run(domain,r.digest)}
  }
}
export function expire(cache,fn){
  if(cache.purge)return cache.purge(fn)
  for(const [k,v] of cache)if(fn(v))cache.delete(k)
}
