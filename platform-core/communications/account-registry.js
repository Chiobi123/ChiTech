/**
 * Connected business account registry (architecture foundation).
 * NO real OAuth tokens stored here. NO fake connected states.
 */
export const PROVIDERS = Object.freeze({
  GMAIL:'gmail', OUTLOOK:'outlook', FACEBOOK_PAGE:'facebook_page', INSTAGRAM:'instagram_business', WHATSAPP_BUSINESS:'whatsapp_business'
});

export function listSupportedProviders() {
  return [
    { id: PROVIDERS.GMAIL, label:'Gmail / Google Workspace', kind:'email', status:'not_connected', auth:'oauth_required', implemented:false },
    { id: PROVIDERS.OUTLOOK, label:'Outlook / Microsoft 365', kind:'email', status:'not_connected', auth:'oauth_required', implemented:false },
    { id: PROVIDERS.FACEBOOK_PAGE, label:'Facebook Page', kind:'social', status:'not_connected', auth:'oauth_required', implemented:false },
    { id: PROVIDERS.INSTAGRAM, label:'Instagram Professional/Business', kind:'social', status:'not_connected', auth:'oauth_required', implemented:false },
    { id: PROVIDERS.WHATSAPP_BUSINESS, label:'WhatsApp Business Platform', kind:'messaging', status:'not_connected', auth:'official_api_required', implemented:false },
  ];
}

export function getProviderStatus(providerId, connectionRecord=null) {
  const base = listSupportedProviders().find(p=>p.id===providerId);
  if (!base) return { id: providerId, status:'unsupported', implemented:false };
  if (!connectionRecord) return { ...base, connection: null };
  // only mark connected when a real authorized connection record exists
  return { ...base, status: connectionRecord.status || 'not_connected', connection: { connectedAt: connectionRecord.connectedAt||null, scopes: connectionRecord.scopes||[], health: connectionRecord.health||'unknown' } };
}
