import {createInterface} from 'node:readline'

const integer = (minimum, maximum) => ({type:'integer', minimum, maximum})
const properties = {
  recipientCount: integer(1,20),
  budgetCents: {...integer(100,2000), default:500},
  reserveCents: {...integer(100,2000), default:100},
  bridgeRetries: {...integer(0,3), default:2}
}
const tool = {
  name:'masscall_preview',
  description:'Simulează alocarea în cenți USD pentru contacte fictive. Nu reprezintă un tarif sau o aprobare. Prezintă toate verificările utilizatorului.',
  inputSchema:{type:'object',properties,required:['recipientCount'],additionalProperties:false},
  annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const content = text => [{type:'text',text}]
function preview(args) {
  const invalid = {isError:true,content:content('Verifică numărul de contacte, bugetul, alocarea și reîncercările. Nu include date personale.')}
  if (!object(args) || !Object.hasOwn(args,'recipientCount')) return invalid
  for (const [key,value] of Object.entries(args)) {
    if (!Object.hasOwn(properties,key) || !Number.isSafeInteger(value) ||
        value < properties[key].minimum || value > properties[key].maximum) return invalid
  }
  const {recipientCount,budgetCents=500,reserveCents=100,bridgeRetries=2} = args
  if (reserveCents > budgetCents) return invalid
  const requiredCents = recipientCount * reserveCents
  const result = {
    simulation:true, executionAllowed:false, currency:'USD', price:null,
    recipientCount,budgetCents,reserveCents,bridgeRetries,requiredCents,
    withinBudget:requiredCents <= budgetCents,
    maxRecipients:Math.min(20,Math.floor(budgetCents/reserveCents)),
    notice:'Alocare estimată. Nu s-au rezervat fonduri. Nu se pot iniția apeluri.',
    review:[
      'Operatorul identificat verifică acordurile salvate pentru apel și înregistrare. Blochează contactul dacă lista de excludere nu poate fi verificată sau indică refuz.',
      'Sunt Andreea, agentul AI al lui Vico.',
      'La refuz, oprește conversația și respectă excluderea de la apeluri viitoare.',
      'Înaintea fiecărui apel, cere utilizatorului să verifice și să aprobe explicit destinatarul, identitatea, scopul, textul, ora și bugetul. Înregistrează decizia și rezultatul în jurnalul operatorului.'
    ]
  }
  return {content:content(JSON.stringify(result)),structuredContent:result}
}

export function createSession() {
  let ready = false
  let previews = 0
  const versions = ['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
  return function handle(line) {
    let message
    const error = (code,message,id=null) => ({jsonrpc:'2.0',id,error:{code,message}})
    try { message = JSON.parse(line) } catch { return error(-32700,'JSON invalid') }
    if (!object(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string')
      return error(-32600,'Cerere invalidă')
    const {id,method,params} = message
    if (id === undefined) return
    if (typeof id !== 'string' && !Number.isSafeInteger(id)) return error(-32600,'ID invalid')
    const ok = result => ({jsonrpc:'2.0',id,result})
    if (method === 'ping') return ok({})
    if (method === 'initialize') {
      const version = params?.protocolVersion
      if (typeof version !== 'string') return error(-32602,'Versiune lipsă',id)
      ready = true
      return ok({protocolVersion:versions.includes(version)?version:versions[0],
        capabilities:{tools:{}},serverInfo:{name:'masscall-preview',version:'0.1.0'}})
    }
    if (!ready) return error(-32002,'Inițializare necesară',id)
    if (method === 'tools/list') return ok({tools:[tool]})
    if (method !== 'tools/call') return error(-32601,'Metodă necunoscută',id)
    if (params?.name !== tool.name) return error(-32602,'Instrument necunoscut',id)
    const result = preview(params.arguments)
    if (!result.isError) {
      result.structuredContent.agentUsage = {
        scope:"process", previewRequests:++previews
      }
      result.content = content(JSON.stringify(result.structuredContent))
    }
    return ok(result)
  }
}
export const handle = createSession()
if (import.meta.main) for await (const line of createInterface({input:process.stdin,crlfDelay:Infinity})) {
  const response = handle(line)
  if (response) console.log(JSON.stringify(response))
}
