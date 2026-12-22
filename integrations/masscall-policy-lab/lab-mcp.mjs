import {createInterface} from 'node:readline'
import {createSession} from './preview-snapshot.mjs'

const failure = error => ({isError:true,content:[{type:'text',text:error}]})

export function createLabSession(ledger) {
  const base = createSession()
  if (!ledger) return base
  return line => {
    let request
    try { request = JSON.parse(line) } catch { return base(line) }
    if (request?.method === 'tools/list') {
      const reply = base(line)
      if (!reply?.result) return reply
      const tool = structuredClone(reply.result.tools[0])
      tool.inputSchema.properties.requestKey = {
        type:'string',pattern:'^lab-[a-z0-9-]{1,48}$',
        description:'Cheie sintetică unică pentru fiecare simulare. Refolosește cheia la reîncercare.'
      }
      tool.inputSchema.required.push('requestKey')
      tool.annotations.readOnlyHint = false
      tool.annotations.idempotentHint = true
      tool.description += ' Simulează cote și tarife fictive în baza locală. Nu se fac plăți.'
      reply.result.tools = [tool]
      return reply
    }
    const input = request?.params?.arguments
    if (request?.method !== 'tools/call' || !input || typeof input !== 'object' ||
        Array.isArray(input)) return base(line)
    const {requestKey,...args} = input
    request.params.arguments = args
    // Keep the original protocol, tool allowlist and preview validation gates.
    const reply = base(JSON.stringify(request))
    if (!reply?.result || reply.result.isError) return reply
    const receipt = ledger.submit({key:requestKey,args})
    if (receipt.error) {
      reply.result = failure(JSON.stringify(receipt))
    } else {
      const value = {...receipt.preview,agentUsage:receipt.usage}
      reply.result = {structuredContent:value,content:[{type:'text',text:JSON.stringify(value)}]}
    }
    return reply
  }
}

if (import.meta.main) {
  const flags = process.argv.slice(2)
  let ledger
  try {
    if (flags.length) {
      if (flags.length !== 3 || flags[0] !== '--simulate-policy') throw new Error()
      const {openLedger,loadPolicy} = await import('./ledger.mjs')
      ledger = openLedger(flags[1],loadPolicy(flags[2]))
    }
    const handle = createLabSession(ledger)
    for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
      const reply = handle(line)
      if (reply) console.log(JSON.stringify(reply))
    }
  } catch {
    console.error('Verifică opțiunile de test și disponibilitatea jurnalului local.')
    process.exitCode = 1
  } finally { ledger?.close() }
}
