// Starts everything the smoke test needs, in order: a fresh local Anvil chain, the five contracts
// deployed to it with the project's own Deploy script, then the dashboard pointed at that chain.
// Playwright runs this as its web server and stops it when the test ends.
//
// The chain uses its own port, so it does not disturb an Anvil chain already running on 8545.
// The Deploy script writes deployments/31337.json, which is not committed.

import { spawn, spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ANVIL_PORT = process.env.E2E_ANVIL_PORT ?? '8546';
const WEB_PORT = process.env.E2E_WEB_PORT ?? '5174';
const RPC_URL = `http://127.0.0.1:${ANVIL_PORT}`;

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(web, '..');
// foundryup installs to ~/.foundry/bin, which is not always on PATH.
const env = { ...process.env, PATH: `${process.env.PATH}:${join(homedir(), '.foundry', 'bin')}` };

const children = [];
function stop(code) {
  for (const child of children) child.kill();
  process.exit(code);
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

function start(command, args, options) {
  const child = spawn(command, args, { stdio: 'inherit', env, ...options });
  child.on('error', (error) => {
    console.error(`Could not start ${command}: ${error.message}`);
    stop(1);
  });
  child.on('exit', (code) => stop(code ?? 1));
  children.push(child);
}

async function chainIsUp() {
  try {
    const response = await fetch(RPC_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
    });
    return (await response.json()).result === '0x7a69';
  } catch {
    return false;
  }
}

if (await chainIsUp()) {
  console.error(`Something is already answering on ${RPC_URL}. Stop it, or set E2E_ANVIL_PORT to a free port.`);
  process.exit(1);
}

start('anvil', ['--port', ANVIL_PORT, '--silent']);
for (let attempt = 0; !(await chainIsUp()); attempt++) {
  if (attempt > 100) {
    console.error('The local chain did not start.');
    stop(1);
  }
  await new Promise((done) => setTimeout(done, 100));
}

const deploy = spawnSync('forge', ['script', 'script/Deploy.s.sol', '--rpc-url', RPC_URL, '--broadcast'], {
  cwd: repo,
  env,
  encoding: 'utf8',
});
if (deploy.status !== 0) {
  console.error(deploy.stdout, deploy.stderr);
  console.error('The contracts could not be deployed to the local chain.');
  stop(1);
}

start(join(web, 'node_modules', '.bin', 'vite'), ['--port', WEB_PORT, '--strictPort'], {
  cwd: web,
  env: { ...env, VITE_CHAIN_ID: '31337', VITE_RPC_URL: RPC_URL },
});
