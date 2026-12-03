/**
 * Request identity and the trust boundary it depends on.
 *
 * The Worker does not authenticate visitors itself. In production it runs
 * behind the Sites edge (*.chatgpt.site), which signs the visitor in and
 * forwards their stable per-site ID in `oai-authenticated-user-id`. That header
 * is plain text with no signature, so it is only meaningful when the request
 * actually came through that edge. Anyone who can reach the Worker another way
 * (a workers.dev URL, a self-hosted deployment of this public repo, a
 * misconfigured proxy) could otherwise set it to any author's ID and read or
 * overwrite their data.
 *
 * So identity is resolved fail-closed: the header is honored only when the
 * request's hostname is one this deployment explicitly trusts. On Cloudflare,
 * `request.url` carries the hostname the request was routed on, and a request
 * cannot be routed to this Worker under a hostname whose zone belongs to
 * someone else, so a direct hit arrives with its own (untrusted) hostname.
 * Everything else gets no identity, and private routes answer 401.
 *
 * Trusted hostnames:
 * - any subdomain of `chatgpt.site` (the Sites edge), always;
 * - exact hostnames listed in `env.TRUSTED_IDENTITY_HOSTS` (comma-separated),
 *   for a custom domain fronted by the same authenticating edge, the local
 *   development server, and tests. Only list a hostname if every request to it
 *   passes through a layer that strips client-supplied identity headers and
 *   sets its own.
 *
 * If you deploy this Worker somewhere else, put an authenticating proxy in
 * front of it that overwrites the header, or replace `requestOwner` with real
 * token verification. Do not add your workers.dev hostname to the list.
 */

export const identityHeader='oai-authenticated-user-id';
const edgeSuffix='.chatgpt.site';
const maxOwnerLength=256;
let warned=false;

/**
 * @param {object|undefined} env Worker bindings.
 * @returns {Set<string>} Lower-cased exact hostnames trusted in addition to the Sites edge.
 */
export function trustedHosts(env){
 const raw=typeof env?.TRUSTED_IDENTITY_HOSTS==='string'?env.TRUSTED_IDENTITY_HOSTS:'';
 return new Set(raw.split(',').map(host=>host.trim().toLowerCase()).filter(Boolean));
}

/**
 * @param {string} hostname Hostname the request was routed on.
 * @param {object|undefined} env Worker bindings.
 * @returns {boolean} Whether identity headers on this hostname come from a trusted edge.
 */
export function isTrustedIdentityHost(hostname,env){
 const host=String(hostname||'').toLowerCase();
 if(host.endsWith(edgeSuffix)&&host.length>edgeSuffix.length)return true;
 return trustedHosts(env).has(host);
}

/**
 * Resolve the signed-in author for a private route, or null when there is none
 * or when the request did not come through a trusted edge.
 * @param {Request} request Incoming request.
 * @param {object|undefined} env Worker bindings.
 * @returns {string|null} Owner ID used to scope every query.
 */
export function requestOwner(request,env){
 const owner=request.headers.get(identityHeader);
 if(!owner)return null;
 const {hostname}=new URL(request.url);
 if(!isTrustedIdentityHost(hostname,env)){
  if(!warned){warned=true;console.warn('Ignoring '+identityHeader+' on untrusted host '+hostname+'. See server/identity.js.');}
  return null;
 }
 // The ID is used as a storage key; reject anything that is not a short, printable token.
 if(owner.length>maxOwnerLength||/[\u0000-\u001f\u007f]/.test(owner))return null;
 return owner;
}
