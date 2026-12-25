"""Exercise only the public training endpoints with ephemeral, fictional data."""
import json
import urllib.request
from urllib.error import HTTPError
import sys
BASE="https://cuas-c2-exercise.shane0372.workers.dev/api/exercise"
def api(path, body=None, session=None, expected=200):
    headers={"User-Agent":"C-UAS-C2-Deployment-Check/1.4 (https://github.com/AzJester/C-UASC2)","Origin":"https://cuas.insightfuldefense.com","Content-Type":"application/json"}
    if session:
        headers["Authorization"]="Bearer "+session["token"]
    req=urllib.request.Request(BASE+path,headers=headers,data=json.dumps(body).encode() if body is not None else None)
    try:
        res=urllib.request.urlopen(req,timeout=15)
    except HTTPError as e:
        res=e
    raw=res.read()
    print(req.get_method(), path.split('/')[1],res.status,flush=True)
    if res.status!=expected:
        detail=(json.loads(raw).get('detail','') if raw[:1]==b'{' else raw.decode(errors="ignore")[:80])
        if len(str(detail))<140: print(str(detail),flush=True)
        sys.exit('Unexpected response')
    if expected>=400:return
    assert res.headers['access-control-allow-origin']==headers["Origin"]
    return json.loads(raw)
assert api('/health')['realtime']=='websocket'
lead=api('/rooms',{'name':'Synthetic deployment check','participantName':'Exercise lead'},expected=201)
state=api('/state',session=lead)
invite=api('/invitations',{'name':'Peer','role':'reviewer'},lead,201)
peer=api('/join',{'inviteToken':invite['inviteToken']})
api('/join',{'inviteToken':invite['inviteToken']},expected=401)
from websockets.sync.client import connect
try:
    with connect(BASE.replace("https:","wss:")+"/live",origin="https://cuas.insightfuldefense.com",subprotocols=["cuas-v1","session."+peer['token']],close_timeout=3) as ws:
        assert ws.recv(timeout=7)=="ready"
        api('/clock',{'action':'start'},lead)
        assert ws.recv(timeout=7)=="changed"
        print("Live update received",flush=True)
except Exception as exc:
    print("Socket check failed",type(exc).__name__,getattr(getattr(exc,"response",None),"status_code",None),flush=True)
    sys.exit(1)
api('/scenario/advance',{},lead)
assert api('/state?after='+str(state['latestSeq']),session=peer)['changes']['reports'][0]['version']==1
api('/clock',{'action':'end'},lead)
assert api('/export',session=lead)['events']==api('/export',session=peer)['events']
print("Two participants, invitation single use, checkpoint delta and identical final ledgers passed")
# Identify the C-UAS C2 deployment checker on requests to the training API
