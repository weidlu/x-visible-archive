/* @meta
{
  "name": "twitter/search",
  "description": "搜索推文",
  "domain": "x.com",
  "args": {
    "query": {"required": true, "description": "Search query"},
    "count": {"required": false, "description": "Number of results (default 20, max 50)"},
    "type": {"required": false, "description": "Result type: latest (default) or top"},
    "cursor": {"required": false, "description": "Pagination cursor (from previous response's next_cursor)"}
  },
  "capabilities": ["network"],
  "readOnly": true,
  "example": "bb-browser site twitter/search \"claude code\""
}
*/

async function(args) {
  if (!args.query) return {error: 'Missing argument: query', hint: 'Provide a search query'};
  const ct0 = document.cookie.split(';').map(c=>c.trim()).find(c=>c.startsWith('ct0='))?.split('=')[1];
  if (!ct0) return {error: 'No ct0 cookie', hint: 'Please log in to https://x.com first.'};

  function findQueryId(src) {
    const patterns = [
      /queryId:\s*"([^"]+)",\s*operationName:\s*"SearchTimeline"/,
      /operationName:\s*"SearchTimeline"[\s\S]{0,240}?queryId:\s*"([^"]+)"/
    ];
    for (const pattern of patterns) {
      const match = src.match(pattern);
      if (match) return match[1];
    }
    return null;
  }

  function findBearer(src) {
    const bearerMatch = src.match(/Bearer\s+([A-Za-z0-9%._-]{80,})/);
    if (bearerMatch) return bearerMatch[1];
    const tokenMatch = src.match(/AAAAAAAAAAAAAAAAAAAAA[A-Za-z0-9%._-]{80,}/);
    return tokenMatch ? tokenMatch[0] : null;
  }

  // Access webpack modules to generate x-client-transaction-id and discover X web internals dynamically.
  let __webpack_require__;
  const chunkId = '__bb_s_' + Date.now();
  window.webpackChunk_twitter_responsive_web.push([[chunkId], {}, (req) => { __webpack_require__ = req; }]);
  let genTxId;
  let queryId;
  let bearer;
  for (const id of Object.keys(__webpack_require__.m)) {
    try {
      // Find txId generator
      if (!genTxId) {
        const m = __webpack_require__(id);
        if (typeof m?.jJ === 'function') genTxId = m.jJ;
        else if (typeof m?.kc === 'function') genTxId = m.kc;
      }
      const src = __webpack_require__.m[id].toString();
      if (!queryId) queryId = findQueryId(src);
      if (!bearer) bearer = findBearer(src);
      if (genTxId && queryId && bearer) break;
    } catch {}
  }
  try {
    const txModule = __webpack_require__(991160);
    if (typeof txModule?.kc === 'function') genTxId = txModule.kc;
  } catch {}
  if (!queryId) return {error: 'Could not discover SearchTimeline query id', hint: 'X frontend internals may have changed.'};
  if (!bearer) return {error: 'Could not discover X web bearer token', hint: 'Reload https://x.com and retry.'};

  const path = '/i/api/graphql/' + queryId + '/SearchTimeline';
  const _h = {
    'Authorization': 'Bearer ' + bearer, 'X-Csrf-Token': ct0,
    'X-Twitter-Auth-Type': 'OAuth2Session', 'X-Twitter-Active-User': 'yes'
  };
  if (genTxId) {
    try {
      const txId = await genTxId('x.com', path, 'GET');
      if (txId) _h['X-Client-Transaction-Id'] = txId;
    } catch {}
  }

  const count = Math.min(parseInt(args.count) || 20, 50);
  const product = (args.type === 'top') ? 'Top' : 'Latest';
  const variablesObject = {
    rawQuery: args.query, count, querySource: 'typed_query', product, withGrokTranslatedBio: false
  };
  if (args.cursor) variablesObject.cursor = args.cursor;
  const variables = JSON.stringify(variablesObject);
  const features = JSON.stringify({
    rweb_video_screen_enabled: false, rweb_cashtags_enabled: true,
    profile_label_improvements_pcf_label_in_post_enabled: true,
    responsive_web_profile_redirect_enabled: false, rweb_tipjar_consumption_enabled: false,
    verified_phone_label_enabled: false, creator_subscriptions_tweet_preview_api_enabled: true,
    responsive_web_graphql_timeline_navigation_enabled: true,
    responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
    premium_content_api_read_enabled: false, communities_web_enable_tweet_community_results_fetch: true,
    c9s_tweet_anatomy_moderator_badge_enabled: true,
    responsive_web_grok_analyze_button_fetch_trends_enabled: false,
    responsive_web_grok_analyze_post_followups_enabled: true,
    rweb_cashtags_composer_attachment_enabled: true,
    responsive_web_jetfuel_frame: true,
    responsive_web_grok_share_attachment_enabled: true,
    responsive_web_grok_annotations_enabled: true,
    articles_preview_enabled: true, responsive_web_edit_tweet_api_enabled: true,
    graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
    view_counts_everywhere_api_enabled: true, longform_notetweets_consumption_enabled: true,
    responsive_web_twitter_article_tweet_consumption_enabled: true,
    tweet_awards_web_tipping_enabled: false,
    content_disclosure_indicator_enabled: true, content_disclosure_ai_generated_indicator_enabled: true,
    responsive_web_grok_show_grok_translated_post: true,
    responsive_web_grok_analysis_button_from_backend: true,
    post_ctas_fetch_enabled: false,
    freedom_of_speech_not_reach_fetch_enabled: true, standardized_nudges_misinfo: true,
    tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
    longform_notetweets_rich_text_read_enabled: true, longform_notetweets_inline_media_enabled: false,
    responsive_web_grok_image_annotation_enabled: true,
    responsive_web_grok_imagine_annotation_enabled: true,
    responsive_web_grok_community_note_auto_translation_is_enabled: true,
    responsive_web_enhance_cards_enabled: false
  });
  const url = path + '?variables=' + encodeURIComponent(variables) + '&features=' + encodeURIComponent(features);
  const resp = await fetch(url, {headers: _h, credentials: 'include'});
  if (!resp.ok) return {error: 'HTTP ' + resp.status, hint: 'queryId may have changed'};
  const d = await resp.json();

  const instructions = d.data?.search_by_raw_query?.search_timeline?.timeline?.instructions || [];
  let tweets = [];
  let next_cursor = null;
  function collectEntry(entry) {
    if (entry.entryId?.startsWith('cursor-bottom-')) {
      next_cursor = entry.content?.value || next_cursor;
      return;
    }
    const r = entry.content?.itemContent?.tweet_results?.result;
    if (!r) return;
    const tw = r.tweet || r;
    const l = tw.legacy || {};
    if (!tw.rest_id) return;
    const u = tw.core?.user_results?.result;
    const nt = tw.note_tweet?.note_tweet_results?.result?.text;
    const screenName = u?.legacy?.screen_name || u?.core?.screen_name;
    tweets.push({id: tw.rest_id, author: screenName,
      name: u?.legacy?.name || u?.core?.name,
      url: 'https://x.com/' + (screenName || '_') + '/status/' + tw.rest_id,
      text: nt || l.full_text || '', likes: l.favorite_count, retweets: l.retweet_count, replies: l.reply_count,
      in_reply_to: l.in_reply_to_status_id_str || undefined, created_at: l.created_at});
  }
  for (const inst of instructions) {
    for (const entry of (inst.entries || [])) {
      collectEntry(entry);
      for (const item of (entry.content?.items || [])) collectEntry(item.item);
    }
  }

  const result = {query: args.query, product, count: tweets.length, tweets};
  if (next_cursor) result.next_cursor = next_cursor;
  return result;
}
