import {test} from 'node:test';
import assert from 'node:assert/strict';
import {activitySpans,estimateReplies,timingStats,transcriptTimeline} from '../public/reply-timing.js';
const spans=(...pairs)=>pairs.map(([startMs,endMs])=>({startMs,endMs}));
test('ignores greeting, groups caller fragments before answer, and preserves overlap and no reply',()=>{
 const rows=estimateReplies(spans([500,800],[1000,1300],[3000,3500],[6200,6600],[8100,9000]),
  spans([0,300],[2200,2750],[3300,4000],[4500,4800],[6900,7400]));
 assert.deepEqual(rows.map(x=>x.gapMs),[900,-200,300,null]);
 assert.deepEqual(timingStats(rows),{count:2,medianMs:600,maxMs:900,overlaps:1,noReply:1});
});
test('separate waveform tracks recover timing, preserve long silence and ignore short pops',()=>{
 function track(...regions){
  const audio=new Float32Array(8000*12).fill(.001);
  for(const [a,b] of regions)for(let i=a*8;i<b*8;i++)audio[i]=.13*Math.sin(i/9);
  return activitySpans(audio,8000);
 }
 const caller=track([1000,1460],[1520,1780],[6500,7000],[9980,10400]);
 const agent=track([100,640],[2100,2140],[5900,6320],[6800,7460]);
 assert.deepEqual(caller,spans([1000,1780],[6500,7000],[9980,10400]));
 assert.deepEqual(estimateReplies(caller,agent).map(row=>row.gapMs),[4120,-200,null]);
 assert.deepEqual(timingStats([]),{count:0,medianMs:null,maxMs:null,overlaps:0,noReply:0});
 assert.deepEqual(activitySpans(new Float32Array(8000).fill(.04),8000),[]);
});

test('transcript pairs only an unambiguous agent line and never uses its timestamp to compute latency',()=>{
 const segments=[
  {channel:1,startMs:100,endMs:700,text:'salut'},
  {channel:0,startMs:1000,endMs:1700,text:'întrebare'},
  {channel:1,startMs:5000,endMs:5900,text:'răspuns'},
  {channel:1,startMs:9000,endMs:9400,text:'aproape'},
  {channel:1,startMs:9300,endMs:9700,text:'aproape 2'}
 ];
 const replies=estimateReplies(spans([1000,1800],[6000,6600],[11000,11800]),spans([100,700],[4800,5900],[9100,9500]));
 const lines=transcriptTimeline(segments,0,replies);
 assert.equal(lines.find(x=>x.text==='salut').gaps.length,0);
 assert.equal(lines.find(x=>x.text==='răspuns').gaps[0].gapMs,3000);
 assert.deepEqual(lines.filter(x=>x.role==='marker').map(x=>[x.startMs,x.gaps[0].gapMs]),[[9100,2500],[11800,null]]);
});

test('caller speaking first flags possible opening; quick filler can be replaced only before the next caller turn',()=>{
 const rows=estimateReplies(spans([160,440],[2000,2500],[8100,9000]),
  spans([1000,1500],[2720,2880],[5900,7400],[9250,9500]));
 assert.equal(rows[0].openingReview,true);
 assert.equal(rows[0].gapMs,560);
 assert.equal(rows[1].openingReview,false);
 assert.equal(rows[1].gapMs,220);
 assert.deepEqual(rows[1].candidateStartsMs,[2720,5900]);
 assert.equal(rows[1].candidateStartsMs[1]-rows[1].callerEndMs,3400);
 assert.equal(timingStats(rows.filter(row=>!row.openingReview)).medianMs,235);
});
