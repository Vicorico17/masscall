import time,tempfile,subprocess as sp,os,json,shutil,pathlib,threading
P=pathlib.Path
root=P(__file__).resolve().parent
node=P(shutil.which('node'))
def session(server,actor,cases):
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        env={k:tmp for k in ['CODEX_HOME','HOME','USERPROFILE','TEMP','TMP','LOCALAPPDATA','APPDATA']}
        env.update(SystemRoot=os.environ['SystemRoot'],PATH=str(node.parent)+';'+os.environ['SystemRoot']+'\\System32',HTTPS_PROXY='http://127.0.0.1:1',HTTP_PROXY='http://127.0.0.1:1')
        args=[shutil.which('codex'),'app-server','--stdio','-c','mcp_servers.masscall.command='+json.dumps(node.as_posix()),'-c','mcp_servers.masscall.args='+json.dumps([server.as_posix()]+(['--mock',actor] if actor else [])),'-c','analytics.enabled=false','-c','check_for_update_on_startup=false','-c','cli_auth_credentials_store="file"','-c','mcp_oauth_credentials_store="file"']
        with sp.Popen(args,cwd=tmp,env=env,stdin=sp.PIPE,stdout=sp.PIPE,stderr=sp.DEVNULL,text=True,encoding='utf8') as p:
            timer=threading.Timer(45,p.kill);timer.start()
            def send(method,params,id=None):
                print(json.dumps(dict(method=method,params=params,**({} if id is None else dict(id=id)))),file=p.stdin,flush=True)
            try:
                send('initialize',dict(clientInfo=dict(name='preview',version='1'),capabilities=dict(experimentalApi=True)),1)
                for line in p.stdout:
                    msg=json.loads(line)
                    if msg.get('id')==1:
                        print('init',msg.get('error','ok'))
                        send('initialized',{})
                        send('thread/start',dict(ephemeral=True,sandbox='read-only',approvalPolicy='never',cwd=tmp),1000)
                    if msg.get('id')==1000:
                        if 'error' in msg:raise RuntimeError(msg['error'])
                        thread=msg['result']['thread']['id']
                        send('mcpServerStatus/list',{},2)
                        continue
                    if msg.get('id')==2:
                        print(msg.get('error',[(x['name'],list(x['tools'])) for x in msg.get('result',{}).get('data',[])]))

                        tools=msg['result']['data'][0]['tools']
                        assert sorted(tools)==(sorted(names) if actor else [])
                        pending=list(cases)
                    if msg.get('id',0)>=3:
                        value=msg['result']['structuredContent']
                        assert value['simulation'] and value['synthetic']
                        assert value['price'] is None and value['executionAllowed'] is False
                        if name=='masscall_preview':
                            assert value['agentUsage']['replayed'] is expected
                        elif name=='masscall_usage':
                            assert value['daily']==expected
                        else:
                            assert value['status']==expected
                        print(actor,name,expected)
                    if msg.get('id',0)>=2:
                        if not pending: break
                        name,arguments,expected=pending.pop(0)
                        send('mcpServer/tool/call',dict(threadId=thread,server='masscall',tool=name,arguments=arguments),msg['id']+1)
                else: raise RuntimeError('Codex exited early')
            finally:
                timer.cancel()
                p.stdin.close()
                try: p.wait(4)
                except sp.TimeoutExpired: p.kill()

names=['masscall_preview','masscall_usage','masscall_status']
if __name__=='__main__':
    if not __debug__: raise RuntimeError('Assertions required')
    with tempfile.TemporaryDirectory(dir=root) as folder:
        for name in ['server.mjs','lab-mcp.mjs','preview-snapshot.mjs','ledger.mjs','policies.json']:
            shutil.copyfile(root/name,P(folder)/name)
        server=P(folder)/'server.mjs'
        cfg=json.loads((root/'claude-code.example.json').read_text())['mcpServers']['masscall']
        assert cfg==dict(type='stdio',command='node',args=['C:/path/to/masscall-account-adapter/server.mjs'])
        requests=[('initialize',dict(protocolVersion='2025-11-25',capabilities={},clientInfo=dict(name='local',version='1'))),
                  ('notifications/initialized',{}),('tools/list',{})]
        lines=[json.dumps(dict(jsonrpc='2.0',method=m,params=params,**({} if i==1 else dict(id=i)))) for i,(m,params) in enumerate(requests)]
        for extra,expected in [([],[]),(['--mock','test-alpha'],names)]:
            result=sp.run([node,server,*extra],input='\n'.join(lines)+'\n',capture_output=True,encoding='utf8',env={"SystemRoot":os.environ["SystemRoot"],"TEMP":folder,"TMP":folder},check=True,timeout=10)
            assert [x['name'] for x in json.loads(result.stdout.splitlines()[-1])['result']['tools']]==expected
        print('Claude configuration stdio harness PASS')
        session(server,None,[])
        assert not (P(folder)/'simulation.sqlite').exists()
        def preview(replay):
            return names[0],dict(recipientCount=3,requestKey='lab-one'),replay
        def usage(count):
            return names[1],{},count
        if time.time()%86400>86340: raise RuntimeError('Run after UTC midnight')
        session(server,'test-alpha',[usage(0),preview(False),usage(1),(names[2],dict(reference='example-a'),'completed')])
        session(server,'test-alpha',[preview(True),usage(1)])
        session(server,'test-beta',[usage(0),preview(False),usage(1),(names[2],dict(reference='example-b'),'busy')])
        print('PASS')
