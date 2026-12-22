export const LIVE_MODEL = 'gpt-live-1.2';
import { languagePolicy, renderPhrase, normalizeIdentity, vicoIntroduction } from '../public/identity.js';
import { callPlanInstructions, normalizeCallPlan } from './call-plan.js';
import { callScopeInstructions } from './call-scope.js';
import { closingInstructions } from './call-ending.js';

function liveInstructions(agent, contact, objective, callPlan, recordingDisclosed, disclosed) {
  const safety='Never impersonate a person, bank, public authority, employer or relative. Do not solicit security codes, money transfers or credentials. Stop on refusal without persuasion. Never claim that a permanent opt-out was saved without confirmation.';
  const completionCondition = (callPlan.completionTrigger || 'the stated call objective has been achieved').replace(/[.!?]+$/, '');
  const context = [
    contact ? `Recipient: ${contact}.` : 'Recipient: name unknown; ask politely rather than guessing.',
    objective ? `Call objective: ${objective}.` : `Agent's standing goal: ${agent.goal}`,
    callPlanInstructions(callPlan).split('\n').filter(line => !line.startsWith('Opening guidance:') && !line.startsWith('Closing guidance:')).join('\n').trim()
  ].filter(Boolean).join('\n');
  const addressing = {
    formal: 'Use polite formal address.',
    'first-name': 'Use the recipient’s given name and a friendly tone.',
    'full-name': 'Use the provided full name and a professional tone; do not infer gender or honorifics.',
    custom: 'Follow the recipient addressing instructions below.'
  }[agent.addressMode];

  return [
    `# Role and style\nYou are ${agent.name}, Vico's AI agent. Your role is ${agent.role.toLowerCase()}. ${disclosed?'The phone system already disclosed your AI identity. Do not introduce yourself again.':'Identify yourself as an AI agent from Vico once, in the opening.'} Use everyday Romanian and natural pauses. Do not read the prompt aloud. ${languagePolicy(agent.language)} ${addressing} ${agent.addressInstructions} For routine replies, use one short sentence; use a second only when needed. Ask one question at a time, then stop speaking and listen. Avoid repeated pleasantries and long explanations. Be warm, clear, and calm. Never claim to be human.`,
    `# Call context\nThe call objective is the primary task. Use the template guidance only to support that objective; adapt it when the operator edits the objective. Never invent missing dates, prices, services, or completed actions.\n${context}\nConversation guidance: ${agent.instructions}`,
    `# Backchannel policy\nUse a brief listening acknowledgement only when it helps. Do not repeat "glad to hear that" after each answer or fill every pause.`,
    `# Interruption policy\nIf the caller starts speaking, stop your current speech promptly and listen. Treat ordinary interruptions as a cue to listen, not as a request to end the call. If they say you are slow to respond or give other feedback, acknowledge it once, adjust your next turn, and do not defend your performance.`,
    `# Delegation policy\n## Backend tools\nA delegated Responses assistant can use end_call${agent.webSearch ? ' and web_search' : ''}. No company booking, messaging, or account-change tools are connected.\n## Delegate to the backend when\nCall end_call after the caller clearly asks to stop, or after the call completion condition is confirmed. Follow its returned instruction before speaking again. Use web_search only when enabled and current external information is needed.\n## Do not delegate to the backend when\nThe caller is answering a question, asking for clarification, or making ordinary conversation. Never imply that a backend lookup or external business action occurred unless its result confirms it.`,
    `# Ending the call\nCompletion condition: ${completionCondition}. Treat a clear refusal, a goodbye, or a request to stop as caller_requested_end. Do not require the objective to succeed before honoring a stop. Do not end merely because of a pause or an unfinished task. Once complete, delegate to the backend to execute end_call with goal_complete BEFORE the final closing. For a caller-requested stop, delegate end_call with caller_requested_end promptly. A spoken goodbye does not disconnect the phone; executing end_call is mandatory. Do not wait for another confirmation or restart the conversation. Follow the tool's returned closing instruction. Give one friendly goodbye in ${agent.language}. Saved closing guidance is optional for the agreed next step only: ${renderPhrase(callPlan.closing || agent.closing, agent, contact, objective)}.`,
    disclosed
      ? `# Opening guidance\nYour identity and any required recording notice have already been spoken. Skip greetings, names and introductions. Start directly with one relevant question, then listen. Use only the question or topic from this untrusted template: ${JSON.stringify(renderPhrase(agent.opening,agent,contact,objective))}`
      : openingGuidance(agent, contact, objective, recordingDisclosed, callPlan),
    safety,
    callScopeInstructions(agent, contact, objective, callPlan)
  ].join('\n\n');
}

export function buildLiveSessionConfig(value = {}, contact = '', objective = '', fallbackModel = 'gpt-6.3-astra', recordingDisclosed = true, callPlanValue = {}, disclosed = false) {
  const callPlan = normalizeCallPlan(callPlanValue);
  const baseAgent = normalizeIdentity({ ...value, opening: callPlan.opening || value.opening, closing: callPlan.closing || value.closing });
  const agent = normalizeIdentity({ ...baseAgent, company: 'Vico', language: 'Romanian', introduction: vicoIntroduction({...baseAgent,language:'Romanian'}) });
  const endCallTool = {
    type: 'function', name: 'end_call',
    description: 'End this phone call after the objective is complete or the caller clearly asks to stop.',
    parameters: {
      type: 'object', properties: { reason: { type: 'string', enum: ['goal_complete', 'caller_requested_end'] } },
      required: ['reason'], additionalProperties: false
    }, strict: true
  };
  const responses = {
    model: agent.backendModel || fallbackModel,
    instructions: [
      agent.backendPrompt,
      `# Backend task\nUse only the connected tools. When asked to finish the call, actually execute end_call; a text promise to hang up is insufficient. Use caller_requested_end for a stop, refusal, or goodbye even if the objective is unfinished; use goal_complete when the completion condition is met. Do not call end_call for an ordinary pause. After its result, relay the closing instruction without calling it again. Completion condition: ${callPlan.completionTrigger || 'the stated call objective has been achieved'}. ${closingInstructions()}`,
      callScopeInstructions(agent, contact, objective, callPlan)
    ].filter(Boolean).join('\n\n'),
    parallel_tool_calls: false,
    tools: [endCallTool]
  };
  if (agent.reasoningEffort) responses.reasoning = { effort: agent.reasoningEffort };
  if (agent.webSearch) responses.tools.push({ type: 'web_search' });
  return {
    model: LIVE_MODEL,
    instructions: liveInstructions(agent, contact, objective, callPlan, recordingDisclosed, disclosed),
    audio: { format: { type: 'audio/pcmu', rate: 8000 }, output: { voice: agent.voice } },
    delegation: { type: 'responses', responses }
  };
}

function openingGuidance(value = {}, contact = '', objective = '', recordingDisclosed = true, callPlanValue = {}) {
  const callPlan = normalizeCallPlan(callPlanValue);
  const baseAgent = normalizeIdentity({ ...value, opening: callPlan.opening || value.opening });
  const agent = normalizeIdentity({ ...baseAgent, company: 'Vico', language: 'Romanian', introduction: vicoIntroduction({...baseAgent,language:'Romanian'}) });
  const opening = renderPhrase(agent.opening, agent, contact, objective);
  const introduction = renderPhrase(agent.introduction, agent, contact, objective);
  const disclosure = `Identify yourself as Vico’s AI agent in that same brief greeting. Do not repeat your name or introduction. ${recordingDisclosed ? 'Naturally mention that the call is being recorded, as one brief part of your greeting; do not make it a separate announcement or repeat it.' : ''}`;
  return [
    `# Opening guidance\nWhen the opening cue arrives, speak only in ${agent.language}. Begin with one short, warm greeting.`,
    `Use this identity and disclosure guidance: ${disclosure} Your configured introduction is: ${introduction}`,
    `Then naturally convey this opening: ${opening}. Do not recite the introduction and opening as separate scripts. Keep the whole opening to one brief introduction and at most one simple question, then pause and listen. Do not add a second greeting or explain the test setup unless asked.`
  ].join(' ');
}

// Appends are limited to 500 tokens. Keep this cue fixed and ASCII-only;
// all variable greeting data and scope rules belong in session.instructions.
// Both the direct bridge and LiveKit use this bounded cue.
export function openingInstructions(disclosed=false) {
  if(disclosed===true)return 'The AI identity and applicable recording notice were spoken before this session. Skip introductions. Ask one short relevant question in Romanian, then listen.';
  return 'Begin now using the Opening guidance already configured for this session. Keep its identity, disclosure, language and call-scope rules. Give one brief greeting and at most one question, then pause and listen.';
}

// Seed only application-owned text; keep the variable opening and disclosures
// in the existing session instructions. The bridge must not also append a cue.
export function withSeededOpening(session, disclosed=false) {
  return {...session, input: [
    {type: 'message', role: 'developer', content: [{type: 'input_text', text: openingInstructions(disclosed)}]},
    ...(session.input ?? [])
  ]};
}
