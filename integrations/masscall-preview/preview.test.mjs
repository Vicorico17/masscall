import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {handle,createSession} from './plugin/server.mjs'
import {fileURLToPath} from 'node:url'
import {campaignPolicy,campaignConstants,normalizeCampaign} from '../../lib/campaigns.js'

const root = fileURLToPath(new URL('./plugin/',import.meta.url))
const read = path => JSON.parse(readFileSync(root+path,'utf8'))
const call = args => ['tools/call',{name:'masscall_preview',arguments:args}]
function run(path,requests) {
  const input = [['initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'test',version:'1'}}],
    ['notifications/initialized'],...requests].map(([method,params],id)=>
    JSON.stringify({jsonrpc:'2.0',method,params,id:id===1?undefined:id})).join('\n')+'\n'
  assert.equal(readFileSync(path,'utf8'),readFileSync(root+'server.mjs','utf8'))
  const [init,...responses] = input.trim().split('\n').map(handle).filter(Boolean)
  assert.equal(init.result.protocolVersion,'2025-06-18')
  assert.equal(responses.length,requests.length)
  return responses
}
for (const [file,token] of [['mcp.json','${PLUGIN_ROOT}'],['.claude-plugin/plugin.json','${CLAUDE_PLUGIN_ROOT}']]) {
  test(file,()=>{
    const server = read(file).mcpServers.masscall
    assert.equal(server.command,'node')
    assert.deepEqual(server.args,[token+'/server.mjs'])
    const [list,quote] = run(server.args[0].replace(token,root),[['tools/list'],call({recipientCount:3})])
    assert.deepEqual(list.result.tools.map(t=>t.name),['masscall_preview'])
    assert.equal(list.result.tools[0].inputSchema.properties.recipientCount.maximum,campaignConstants.MAX_RECIPIENTS)
    const result = quote.result.structuredContent
    for (const [key,value] of Object.entries(campaignPolicy())) assert.equal(result[key],value)
    assert.equal(result.requiredCents,300)
    assert.equal(result.executionAllowed,false)
    assert.equal(result.price,null)
    assert.match(quote.result.content[0].text,/agentul AI/)
    assert.equal(read('plugin.json').name,read('.claude-plugin/plugin.json').name)
  })
}
test('campaign admission boundaries',()=>{
  const counts = [1,5,6,20]
  const results = run(root+'server.mjs',counts.map(recipientCount=>call({recipientCount})))
  counts.forEach((count,i)=>{
    const normalize = ()=>normalizeCampaign({name:'Test',group:'Test',objective:'Test',from:'+12025550199',
      runAt:'2030-01-02T10:00:00Z',recipients:Array.from({length:count},(_,n)=>({
        phone:String(12025550100+n).replace(/^/,'+'),callConsent:true,recordingConsent:true
      }))},new Date('2030-01-01T10:00:00Z'))
    if(results[i].result.structuredContent.withinBudget) assert.equal(normalize().reservedCents,0)
    else assert.throws(normalize,/Buget insuficient/)
  })
})
test('reject overrides and execution',()=>{
  const bad = [null,{},...[0,21,1.5,'1'].map(recipientCount=>({recipientCount})),
    ...[{live:true},{approved:true},{phone:'private'},{budgetCents:2001},{reserveCents:501},{bridgeRetries:4}].map(x=>({recipientCount:1,...x}))]
  const results = run(root+'server.mjs',[...bad.map(call),['tools/call',{name:'create'}],['pay']])
  assert.equal(results.pop().error.code,-32601)
  assert.equal(results.pop().error.code,-32602)
  for(const item of results) assert.equal(item.result.isError,true)
  assert.doesNotMatch(JSON.stringify(results),/private/)
})


test('agent usage is local and independent of contact count and budget',()=>{
  function start(){
    const dispatch = createSession()
    let id = 0
    const request = ([method,params])=>dispatch(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})).result
    request(['initialize',{protocolVersion:'2025-11-25'}])
    return request
  }
  const first = start()
  first(['tools/list'])
  assert.equal(first(call({recipientCount:0})).isError,true)
  const over = first(call({recipientCount:6}))
  assert.equal(over.structuredContent.withinBudget,false)
  assert.deepEqual(JSON.parse(over.content[0].text).agentUsage,{scope:'process',previewRequests:1})
  const args = call({recipientCount:3})
  const {agentUsage,...estimate} = first(args).structuredContent
  assert.equal(agentUsage.previewRequests,2)
  const {agentUsage:fresh,...other} = start()(args).structuredContent
  assert.equal(fresh.previewRequests,1)
  assert.deepEqual(estimate,other)
  assert.equal(estimate.price,null)
  assert.equal(estimate.executionAllowed,false)
})
