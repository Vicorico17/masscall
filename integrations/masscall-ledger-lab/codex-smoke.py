import tempfile,subprocess as sp,os,json,shutil,pathlib,threading
P=pathlib.Path
root=P(__file__).resolve().parent
node=P(shutil.which('node'))
def session(server,actor,cases):
 with tempfile.TemporaryDirectory(dir=root) as tmp:
  env={k:tmp for k in ['CODEX_HOME','HOME','USERPROFILE','TEMP','TMP','LOCALAPPDATA','APPDATA']}
  env.update(SystemRoot=os.environ['SystemRoot'],PATH=str(node.parent)+';'+os.environ['SystemRoot']+'\\System32',HTTPS_PROXY='http://127.0.0.1:1',HTTP_PROXY='http://127.0.0.1:1')
  args=[shutil.which('codex'),'app-server','--stdio','-c','mcp_servers.masscall.command='+json.dumps(node.as_posix()),'-c','mcp_servers.masscall.args='+json.dumps([server.as_posix()]+(['--test-ledger',actor] if actor else [])),'-c','analytics.enabled=false','-c','check_for_update_on_startup=false','-c','cli_auth_credentials_store="file"','-c','mcp_oauth_credentials_store="file"']
  with sp.Popen(args,cwd=tmp,env=env,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.DEVNULL,text=True,encoding='utf8') as p:
   timer=threading.Timer(20,p.kill);timer.start()
   def send(method,params,id=None):
    print(json.dumps(dict(method=method,params=params,**({} if id is None else dict(id=id)))),file=p.stdin,flush=True)
   try:
    send('initialize',dict(clientInfo=dict(name='preview',version='1'),capabilities=dict(experimentalApi=True)),1)
    for line in p.stdout:
     msg=json.loads(line)
     if msg.get('id')==1:
      print('init',msg.get('error','ok'))
      send('initialized',{})
      send('thread/start',dict(ephemeral=True,sandbox='read-only',approvalPolicy='never',cwd=tmp),10)
     if msg.get('id')==10:
      if 'error' in msg:raise RuntimeError(msg['error'])
      thread=msg['result']['thread']['id']
      send('mcpServerStatus/list',{},2)
      continue
     if msg.get('id')==2:
      print(msg.get('error',[(x['name'],list(x['tools'])) for x in msg.get('result',{}).get('data',[])]))
      counts=list(cases)
      tool=msg['result']['data'][0]['tools']['masscall_preview']
      assert ('requestKey' in tool['inputSchema']['required']) == bool(actor)
     if msg.get('id',0)>=3:
      data=msg.get('result',{})
      result=data.get('structuredContent') or {}
      if actor and isinstance(expected,str):
       assert data.get('isError') and data['content'][0]['text']==expected, data
       print(actor,expected)
      else:
       assert result['executionAllowed'] is False and result['price'] is None
       usage=result['agentUsage']
       actual=(usage['identity'],usage['ordinal'],usage['total'],usage['replayed']) if actor else usage['scope']
       assert actual==expected,actual
       print(actual)
     if msg.get('id',0)>=2:
      if not counts: break
      inputs,expected=counts.pop(0)
      send('mcpServer/tool/call',dict(threadId=thread,server='masscall',tool='masscall_preview',arguments=inputs),msg['id']+1)
    else: raise RuntimeError('Codex exited early')
   finally:
    timer.cancel();p.stdin.close()
    try:p.wait(4)
    except sp.TimeoutExpired:p.kill()

if __name__=='__main__':
 if not __debug__: raise RuntimeError('Assertions required')
 with tempfile.TemporaryDirectory(dir=root) as folder:
  for name in ['lab-mcp.mjs','preview-snapshot.mjs','ledger.mjs']:
   shutil.copyfile(root/name,P(folder)/name)
  server=P(folder)/'lab-mcp.mjs'
  a,b='test-alpha','test-beta'
  x=dict(requestKey='lab-one',recipientCount=3)
  session(server,None,[({'recipientCount':3},'process')])
  assert not (P(folder)/'usage.sqlite').exists()
  session(server,a,[(x,(a,1,1,False)),(dict(x,budgetCents=500),(a,1,1,True)),
                    (dict(x,recipientCount=4),'key_conflict'),({'recipientCount':3},'invalid_request'),
                    (dict(requestKey='lab-two',recipientCount=6),(a,2,2,False))])
  session(server,a,[(x,(a,1,2,True))])
  session(server,b,[(x,(b,1,1,False))])
  print('PASS')
