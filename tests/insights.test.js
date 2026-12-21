import test from 'node:test';
import assert from 'node:assert/strict';
import {suggestReview} from '../public/insights.js';
const caller=text=>({role:'caller',text});
test('Caller refusal overrides confirmation and agent text',()=>{
 const turns=[caller('Da, confirm.'),caller('Nu mă mai sunați.'),{role:'agent',text:'Confirm'}];
 const suggestion=suggestReview(turns);
 assert.equal(suggestion.result,'not_interested');
 assert.equal(suggestion.quote,turns[1].text);
});
test('No assumptions based on agent speech or missing caller audio',()=>{
 assert.equal(suggestReview([{role:'agent',text:'Confirm.'}]).result,'');
 assert.equal(suggestReview([caller('Nu confirm.')]).result,'');
 assert.equal(suggestReview([caller('Ați greșit numărul.')]).result,'wrong_number');
 assert.equal(suggestReview([caller('Confirm.')]).result,'goal_met');
});
