/**
 * In-memory orchestration store (Stage 6). No DB assumptions.
 */
function createInMemoryOrchestratorStore() {
  const orchestrations = new Map();
  const tasks = new Map(); // key: `${orchId}:${taskId}`
  function key(orchId, taskId) { return `${orchId}::${taskId}`; }
  return {
    async saveOrchestration(record) { if (!record || !record.orchestrationId) throw new Error('orchestrationId required'); orchestrations.set(record.orchestrationId, JSON.parse(JSON.stringify(record))); return { ok: true }; },
    async getOrchestration(orchestrationId) { const v = orchestrations.get(orchestrationId); return v ? JSON.parse(JSON.stringify(v)) : null; },
    async saveTaskResult(orchestrationId, taskId, result) { if (!orchestrationId || !taskId) throw new Error('orchestrationId and taskId required'); tasks.set(key(orchestrationId, taskId), JSON.parse(JSON.stringify({ orchestrationId, taskId, result, savedAt: new Date().toISOString() }))); return { ok: true }; },
    async getTaskResult(orchestrationId, taskId) { const v = tasks.get(key(orchestrationId, taskId)); return v ? JSON.parse(JSON.stringify(v)) : null; },
    async listTasks(orchestrationId) { return Array.from(tasks.values()).filter(v => v.orchestrationId === orchestrationId).map(v => JSON.parse(JSON.stringify(v))); },
    _debug: { orchestrations, tasks }
  };
}
module.exports = { createInMemoryOrchestratorStore };
