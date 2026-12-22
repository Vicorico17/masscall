import time,sqlite3,tempfile,subprocess as sp,os,json,shutil,pathlib,threading
P=pathlib.Path
root=P(__file__).resolve().parent
node=P(shutil.which('node'))
def session(server,actor,cases):
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        env={k:tmp for k in ['CODEX_HOME','HOME','USERPROFILE','TEMP','TMP','LOCALAPPDATA','APPDATA']}
        env.update(SystemRoot=os.environ['SystemRoot'],PATH=str(node.parent)+';'+os.environ['SystemRoot']+'\\System32',HTTPS_PROXY='http://127.0.0.1:1',HTTP_PROXY='http://127.0.0.1:1')
        args=[shutil.which('codex'),'app-server','--stdio','-c','mcp_servers.masscall.command='+json.dumps(node.as_posix()),'-c','mcp_servers.masscall.args='+json.dumps([server.as_posix()]+(['--simulate-policy',actor,'sandbox' if actor=='test-alpha' else 'daily-test'] if actor else [])),'-c','analytics.enabled=false','-c','check_for_update_on_startup=false','-c','cli_auth_credentials_store="file"','-c','mcp_oauth_credentials_store="file"']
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
                        counts=list(cases)
                        if actor=='test-alpha' and time.time()%60>50:
                            time.sleep(61-time.time()%60)
                        tool=msg['result']['data'][0]['tools']['masscall_preview']
                        assert ('requestKey' in tool['inputSchema']['required']) == bool(actor)
                    if msg.get('id',0)>=3:
                        data=msg.get('result',{})
                        result=data.get('structuredContent') or {}
                        if isinstance(expected,str):
                            assert data.get('isError') and not result
                            error=json.loads(data['content'][0]['text'])
                            assert error['error']==expected,error
                            if expected=='quota_exceeded':
                                wait=error['retryAfterSeconds']
                                assert 1<=wait<=(60 if actor=='test-alpha' else 86400)
                                print('retry seconds',wait)
                            print(actor,expected)
                        else:
                            assert result['simulation'] is True and result['executionAllowed'] is False and result['price'] is None
                            usage=result['agentUsage']
                            if actor:
                                assert usage['synthetic'] is True and usage['identity']==actor
                                assert usage['microUsdPerPreview']==2500 and usage['currency']=='USD'
                                actual=(usage['daily'],usage['simulatedDayCents'],usage['simulatedDeltaCents'],usage['replayed'])
                            else:
                                actual=(usage['scope'],usage['previewRequests'])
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
        policies=json.loads((root/'policies.json').read_text())
        policies['daily-test']=dict(policies['sandbox'],perMinute=10,perDay=5)
        (P(folder)/'policies.json').write_text(json.dumps(policies))
        db=P(folder)/'simulation.sqlite'
        session(server,None,[({'recipientCount':3},('process',1))])
        assert not db.exists()
        def request(i):
            return dict(requestKey=f'lab-{i}',recipientCount=3)
        rows=[(request(i),(i,int(i>=4),int(i==4),False)) for i in range(1,6)]
        retry=(dict(request(4),budgetCents=500),(4,1,1,True))
        denied=(request(6),'quota_exceeded')
        if time.time()%86400>86340:
            raise RuntimeError('Run again after UTC midnight')
        session(server,a,rows+[denied,retry,(dict(request(4),recipientCount=2),'key_conflict')])
        session(server,a,[retry])
        session(server,b,rows+[denied,retry])
        session(server,b,[denied,retry])
        conn=sqlite3.connect(db)
        try:
            totals=conn.execute('SELECT actor,count(*) FROM simulated_events GROUP BY actor ORDER BY actor').fetchall()
            assert totals==[(a,5),(b,5)],totals
            print('PASS',totals)
        finally:
            conn.close()
