import {createInterface} from 'node:readline'
import {createLabSession} from './lab-mcp.mjs'
import {openLedger,loadPolicy} from './ledger.mjs'

const owners=['test-alpha','test-beta']
const refs=['example-a','example-b']
const sid=i=>'CA'+String(i).repeat(32)
const scopes=new Map([['masscall_preview','preview:simulate'],['masscall_usage','usage:read'],['masscall_status','status:read']])
const object=x=>x!==null && typeof x==='object' && !Array.isArray(x)
const readonly=(name,description,properties={})=>({name,description,
  inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}})
const usageTool=readonly('masscall_usage','Totaluri fictive de simulare pentru azi (UTC). Fără sold sau facturare.')
const statusTool=readonly('masscall_status','Starea unui exemplu fictiv al contului. Nu inițiază apeluri.',
  {reference:{type:'string',enum:refs}})
const text=value=>[{type:'text',text:JSON.stringify(value)}]
const deny=()=>({isError:true,content:text({error:'indisponibil'})})
function success(fields) {
  const value={...fields,simulation:true,synthetic:true,executionAllowed:false,price:null}
  return {structuredContent:value,content:text(value)}
}

// A bound, in-process fixture. No HTTP, cookies, user-controlled URLs or real identifiers.
export function fixture(owner) {
  const i=owners.indexOf(owner)
  if (i<0) throw Error('Cont de test invalid')
  const phone='fixture-'+owner
  const grant={owner,subject:phone,scopes:[...scopes.values()],revoked:false,expires:Date.now()+3600000}
  const me={phone,active:true,hasCustomer:true,needsPayment:false,callsEnabled:false,number:null,agent:{}}
  const calls=new Map([[sid(i),{sid:sid(i),status:i?'busy':'completed'}]])
  return {grant,me,calls,authenticate:()=>grant,
    get(path) {
      if (path==='/api/studio?action=me') return {status:200,body:me}
      for (const [id,body] of calls) {
        if (path==='/api/studio?action=call-status&call='+id) return {status:200,body}
      }
      return {status:404}
    }}
}

export function adapter({owner,transport,path,clock=Date.now}={}) {
  const enabled=owners.includes(owner) && !!transport
  let ledger, ready=false
  const session=createLabSession({submit:input=>store().submit(input)})
  function store() {
    return ledger??=openLedger(owner,loadPolicy('sandbox'),path,clock)
  }
  function allowed() {
    if (!enabled) return []
    const g=transport.authenticate()
    const now=clock()
    if (!g || g.revoked!==false || g.owner!==owner || g.subject!=='fixture-'+owner ||
        !Number.isSafeInteger(g.expires) || !Number.isSafeInteger(now) || g.expires<=now ||
        !Array.isArray(g.scopes)) return []
    const {status,body}=transport.get('/api/studio?action=me')
    if (status!==200 || body?.phone!==g.subject || body.active!==true ||
        body.hasCustomer!==true || body.needsPayment!==false || body.callsEnabled!==false) return []
    return [...scopes].filter(([,scope])=>g.scopes.includes(scope)).map(([name])=>name)
  }
  function handle(line) {
    let q
    try {q=JSON.parse(line)} catch {return session(line)}
    if (!object(q) || q.jsonrpc!=='2.0' || q.id===undefined ||
        !(Number.isSafeInteger(q.id)||typeof q.id==='string') ||
        !['tools/list','tools/call'].includes(q.method) || !ready) {
      const reply=session(line)
      if (q?.method==='initialize' && reply?.result) ready=true
      return reply
    }
    const ok=result=>({jsonrpc:'2.0',id:q.id,result})
    try {
      const names=allowed()
      if (q.method==='tools/list') {
        const tools=[...session(line).result.tools,usageTool,statusTool].filter(t=>names.includes(t.name))
        return ok({tools})
      }
      const {name,arguments:args={}}=q.params??{}
      if (!names.includes(name) || !object(args)) return ok(deny())
      if (name==='masscall_preview') {
        const reply=session(line)
        if (reply.result?.structuredContent) {
          const {agentUsage,...preview}=reply.result.structuredContent
          const {identity,key,...receipt}=agentUsage
          return ok(success({...preview,agentUsage:receipt}))
        }
        return reply
      }
      if (name==='masscall_usage' && !Object.keys(args).length) return ok(success(store().summary()))
      if (name!=='masscall_status' || Object.keys(args).length!==1 ||
          refs.indexOf(args.reference)!==owners.indexOf(owner)) return ok(deny())
      const id=sid(owners.indexOf(owner))
      const {status,body}=transport.get('/api/studio?action=call-status&call='+id)
      if (status!==200 || body?.sid!==id || !['completed','busy','failed','no-answer'].includes(body.status)) return ok(deny())
      return ok(success({status:body.status}))
    } catch {return ok(q.method==='tools/list'?{tools:[]}:deny())}
  }
  return {handle,close:()=>ledger?.close()}
}

if (import.meta.main) {
  const flags=process.argv.slice(2)
  if (flags.length && (flags.length!==2 || flags[0]!=='--mock' || !owners.includes(flags[1]))) {
    console.error('Sunt permise numai conturile fictive de test.')
    process.exitCode=1
  } else {
    const owner=flags[1]
    const server=adapter(owner?{owner,transport:fixture(owner)}:{})
    try {
      for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
        const reply=server.handle(line)
        if (reply) console.log(JSON.stringify(reply))
      }
    } finally {server.close()}
  }
}
