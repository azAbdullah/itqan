import { createRemoteJWKSet } from 'jose';
import { handle, runCron } from './app';
import type { Deps, Env } from './env';

const deps: Deps = {
  now: () => Date.now(),
  fetch: (input, init) => fetch(input, init),
  googleKeys: createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),
};

export default {
  fetch: (request, env) => handle(request, env, deps),
  scheduled: (_event, env) => runCron(env, deps),
} satisfies ExportedHandler<Env>;
