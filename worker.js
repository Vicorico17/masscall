import {createServer} from 'node:http';
import {httpServerHandler} from 'cloudflare:node';
import config from './api/config.js';
import demo from './api/demo.js';
import reporting from './api/reporting.js';
import studio from './api/studio.js';
import prompts from './api/prompts.js';
import campaigns from './api/campaigns.js';
import rehearsal from './api/rehearsal.js';
import telephony from './api/telephony.js';

const routes = new Map(Object.entries({reporting,reviews:reporting,activity:reporting,config,demo,studio,prompts,campaigns,rehearsal,telephony}));
createServer(async (req,res) => {
  const name = new URL(req.url,'http://localhost').pathname.slice(5);
  const handler = routes.get(name);
  if (!handler) return res.writeHead(404).end();
  try {
    await handler(req,res);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
}).listen(8080);
const api = httpServerHandler({port:8080});

export default {
  async fetch(request,env,ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path.startsWith('/api/')) return api.fetch(request,env,ctx);
    if (['/studio','/studio/','/studio.html','/dashboard.html','/demo.html'].includes(path)) {
      url.pathname = path === '/demo.html' ? '/' : '/dashboard';
      return Response.redirect(url,308);
    }
    if (path === '/') url.pathname = '/demo.html';
    if (path === '/workspace' || path === '/workspace/') url.pathname = '/studio.html';
    if (path === '/dashboard') url.pathname = '/dashboard.html';
    const asset = await env.ASSETS.fetch(new Request(url,request));
    const response = new Response(asset.body,asset);
    response.headers.set('X-Content-Type-Options','nosniff');
    response.headers.set('X-Frame-Options','DENY');
    return response;
  }
};
