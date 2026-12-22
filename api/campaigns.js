import {auditOperator} from '../lib/operator-audit.js';
import {outboundAvailable,authorize,json,readBody,twilio} from '../lib/telephony.js';
import {createCampaign,getCampaigns,cancelCampaign,runCampaignJob,verifyCampaignSignature,campaignConstants} from '../lib/campaigns.js';

export const config={api:{bodyParser:false}};

async function rawBody(req){
 if(typeof req.rawBody==='string')return req.rawBody;
 if(Buffer.isBuffer(req.rawBody))return req.rawBody.toString('utf8');
 if(typeof req.body==='string')return req.body;
 if(Buffer.isBuffer(req.body))return req.body.toString('utf8');
 if(req.body&&typeof req.body==='object')return JSON.stringify(req.body);
 let value='';for await(const chunk of req){value+=chunk;if(value.length>8192)throw new Error('Request too large.')}return value||'{}';
}
export default async function handler(req,res){
 const url=new URL(req.url,'http://localhost'),action=url.searchParams.get('action');
 let role;
 const reply=(status,data)=>{
  if(role&&req.method==='POST'){
   const failed=status>=500||['failed','needs_review'].includes(data.status);
   const blocked=status>=400||['disabled','budget_limit','stale-job','too-early','cancelled'].includes(data.status);
   auditOperator('campaign-'+action,failed?'failed':blocked?'blocked':'accepted',role);
  }
  return json(res,status,data);
 };
 try{
  if(req.method==='POST'&&action==='run'){
   const bodyText=await rawBody(req),signature=req.headers['upstash-signature'];
   const origin=process.env.MASSCALL_PUBLIC_URL||process.env.SITE_URL||(process.env.VERCEL_PROJECT_PRODUCTION_URL&&`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
   let callback='';try{callback=new URL(origin).origin+campaignConstants.CALLBACK_PATH}catch{}
   if(!callback||!verifyCampaignSignature(signature,bodyText,callback))return reply(401,{error:'Invalid scheduler signature.'});
   role="scheduler";
   let body;try{body=JSON.parse(bodyText)}catch{return reply(400,{error:'Invalid job payload.'})}
   if(typeof body.campaignId!=='string'||typeof body.dispatchToken!=='string')return reply(400,{error:'Invalid campaign job.'});
   if(!outboundAvailable())return reply(200,{status:'disabled'});
   return reply(200,await runCampaignJob(body.campaignId,body.dispatchToken));
  }
  if(!authorize(req))return reply(401,{error:'Workspace authentication required.'});
  role='owner';
  if(req.method==='GET'&&action==='list')return reply(200,{campaigns:await getCampaigns()});
  if(req.method==='POST'&&action==='create'){
   if(!outboundAvailable()||process.env.ENABLE_LIVE_CALLS!=='true')return reply(403,{error:'Live calls are disabled for this workspace.'});
   if(!/^wss:\/\/[^/?#\s]+\/media$/.test(String(process.env.VOICE_BRIDGE_URL||''))||!process.env.VOICE_BRIDGE_SECRET)return reply(503,{error:'Configure the secure voice bridge before scheduling calls.'});
   const body=await readBody(req),number=String(body.from||'');
   const owned=await twilio('IncomingPhoneNumbers.json?PhoneNumber='+encodeURIComponent(number));
   if(!owned.incoming_phone_numbers?.some(item=>item.phone_number===number))return reply(400,{error:'Caller ID must belong to this workspace.'});
   const campaign=await createCampaign(body);return reply(201,{campaign});
  }
  if(req.method==='POST'&&action==='cancel'){
   const body=await readBody(req);return reply(200,{campaign:await cancelCampaign(body.id)});
  }
  return reply(405,{error:'Method not allowed.'});
 }catch(error){return reply(error.status>=400&&error.status<500?error.status:502,{error:error.message||'Campaign request failed.'})}
}
