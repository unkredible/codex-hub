const { readFileSync, writeFileSync } = require('node:fs');
const { createInterface } = require('node:readline');

const fixture = process.env.CODEX_HUB_TEST_RPC;
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  const state = JSON.parse(readFileSync(fixture, 'utf8'));
  const reply = (result) => console.log(JSON.stringify({ id, result }));
  if (method === 'initialize') return reply({});
  if (method === 'project/list') return reply({ data: state.projects });
  if (method === 'thread/list') return reply({ data: [] });
  if (state.rejectWrites) return console.log(JSON.stringify({ id, error: 'Test failure' }));
  const project = state.projects.find((item) => item.id === params.projectId);
  if (method === 'project/delete') state.projects = state.projects.filter((item) => item !== project);
  else if (method === 'project/update' && project) {
    const { projectId, ...changes } = params;
    Object.assign(project, changes);
  } else {
    return console.log(JSON.stringify({ id, error: 'Unexpected test request' }));
  }
  writeFileSync(fixture, JSON.stringify(state));
  return reply({ project });
});
