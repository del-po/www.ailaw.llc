// ==========================================================
// Core: service workflows
// A service's workflow is the list of steps every order of it runs
// (Services/{slug}.workflow), set in the Admin Panel → Services. A
// service without one falls back to its plugin's steps (Plugins/{id}.steps)
// for chat orders, as before; checkout and admin orders run only a
// workflow set on the service itself.
// One step: { stepNo, owner, capability, clientLabel, lawyerTask, config }
//   owner       chat (AI Law does it) | lawyer (waits in the task desk)
//   capability  what a chat step does: collect, await_payment, calculate,
//               deliver, event (waits until config.event has happened:
//               orders/events.js), or a plugin's own (orders/steps.js)
//   config      needsFile, needsApproval, dueDays, email (deliver),
//               progress: weight (how much it counts, default 1),
//               estimateDays (how long it usually takes), optional (a
//               conditional step; skipped, it doesn't count) — orders/progress.js,
//               and anything a capability reads (e.g. calculate's base, rate, output)
// ==========================================================

import { ApiError, cleanText } from '../shared/app.js';
import { pluginRecords } from '../doors/loader.js';
import { eventList } from '../orders/events.js';

export const OWNERS = ['chat', 'lawyer'];
// The step types the workflow editor offers; plugins may run others
export const CAPABILITIES = ['event', 'collect', 'await_payment', 'calculate', 'deliver', 'task'];
const MAX_STEPS = 30;

// A workflow from the Admin Panel → a checked list, numbered 1, 2, 3 …
export function cleanWorkflow(input) {
  if (!Array.isArray(input)) throw new ApiError('INVALID_WORKFLOW');
  if (input.length > MAX_STEPS) throw new ApiError('TOO_MANY_STEPS');
  return input.map((raw, i) => {
    const owner = OWNERS.includes(raw?.owner) ? raw.owner : 'chat';
    const capability = owner === 'lawyer' ? 'task' : cleanText(raw?.capability || '', 40, 'INVALID_WORKFLOW');
    // "task" is the lawyer's own kind of step; AI Law's steps need one it can run
    if (owner === 'chat' && (!/^[a-z_]{2,40}$/.test(capability) || capability === 'task')) {
      throw new ApiError('INVALID_WORKFLOW');
    }
    const clientLabel = cleanText(raw?.clientLabel, 120, 'INVALID_WORKFLOW');
    if (!clientLabel) throw new ApiError('STEP_LABEL_REQUIRED');
    const given = raw?.config && typeof raw.config === 'object' && !Array.isArray(raw.config) ? raw.config : {};
    const config = { ...given };
    config.needsFile = given.needsFile === true;
    config.needsApproval = owner === 'lawyer' && given.needsApproval === true;
    const days = Math.round(Number(given.dueDays) || 0);
    config.dueDays = days > 0 && days <= 365 ? days : 0;
    const weight = Number(given.weight);
    config.weight = weight > 0 && weight <= 100 ? Math.round(weight * 100) / 100 : 1;
    const estimate = Number(given.estimateDays);
    config.estimateDays = estimate > 0 && estimate <= 365 ? Math.round(estimate * 10) / 10 : 0;
    config.optional = given.optional === true;
    if (capability === 'deliver') config.email = given.email !== false;
    // A step that waits for an event needs one the system knows
    if (capability === 'event') {
      config.event = String(given.event || '');
      if (!eventList().some((e) => e.key === config.event)) throw new ApiError('INVALID_WORKFLOW');
    }
    if (JSON.stringify(config).length > 2000) throw new ApiError('INVALID_WORKFLOW');
    return {
      stepNo: i + 1,
      stepId: cleanText(raw?.stepId || '', 60, 'INVALID_WORKFLOW'),
      owner,
      capability,
      clientLabel,
      lawyerTask: cleanText(raw?.lawyerTask || '', 2000, 'INVALID_WORKFLOW'),
      config,
    };
  });
}

// The steps a new order of this service runs. fromChat: a chat order may
// fall back to the service plugin's own steps.
export async function workflowOf(service, fromChat = false) {
  if (Array.isArray(service?.workflow) && service.workflow.length) return service.workflow;
  if (!fromChat || !service?.plugin) return [];
  return (await pluginRecords())[service.plugin]?.steps || [];
}
