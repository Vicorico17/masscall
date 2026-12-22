import test from 'node:test'
import assert from 'node:assert/strict'
// Query excludes the legacy-flow loader override. Only fetch is simulated.
import handler from '../api/telephony.js?guard'

test('operator guard runs after authentication and before permission, attempt or purchase; hangup stays independent',async t=>{
  const saved=process.env
  process.env={...saved,ENABLE_LIVE_CALLS:'true',ENABLE_NUMBER_PURCHASES:'true',
    MASSCALL_ADMIN_TOKEN:'test-workspace-token-123456789',TWILIO_ACCOUNT_SID:'fixture',TWILIO_AUTH_TOKEN:'fixture'}
  t.after(()=>{process.env=saved})
  const sid='CA'+'a'.repeat(32)
  let before='in-progress',after='completed',writes=0,foreign=false
  const fetch=t.mock.method(globalThis,'fetch',async(url,opts)=>{
    assert.ok(url.endsWith('/Calls/'+sid+'.json'))
    if(opts.method==='GET')return Response.json({sid:foreign?'CA'+'b'.repeat(32):sid,status:writes?after:before})
    assert.equal(opts.method,'POST')
    assert.equal(opts.body.toString(),before==='in-progress'?'Status=completed':'Status=canceled')
    writes++
    if(before==='queued')throw Error('lost')
    return Response.json({status:'completed'})
  })
  let reads=0
  async function send(action,auth=true,body={call:sid}){
    const req={url:'/api/telephony?action='+action,method:action==='engine-config'?'GET':'POST',
      headers:{authorization:auth?'Bearer test-workspace-token-123456789':''},
      get body(){reads++;return body}}
    const res={writeHead(code){this.code=code},end(body){this.data=JSON.parse(body)}}
    await handler(req,res)
    return res
  }
  assert.equal((await send('call',false)).code,401)
  assert.equal((await send('engine-config')).data.callsEnabled,false)
  for(const action of ['call','purchase'])assert.equal((await send(action)).code,403)
  assert.equal(reads,0)
  assert.equal(fetch.mock.callCount(),0)
  assert.equal((await send('hangup')).data.status,'completed')
  assert.equal(fetch.mock.callCount(),3)
  assert.equal((await send('hangup',false)).code,401)
  for(const body of [{call:sid,extra:true},{call:'bad'}])assert.equal((await send('hangup',true,body)).code,400)
  writes=0;foreign=true
  assert.equal((await send('hangup')).data.outcome,'unknown')
  foreign=false;before='completed'
  assert.equal((await send('hangup')).data.termination,'already-ended')
  assert.equal(writes,0)
  before='queued';after='in-progress'
  assert.equal((await send('hangup')).data.outcome,'unknown')
  assert.equal(writes,1)
  writes=0;after='canceled'
  assert.equal((await send('hangup')).data.termination,'canceled')
  assert.equal(writes,1)
})
