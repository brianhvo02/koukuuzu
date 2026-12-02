// Cloudflare Pages Function: GET /wx/hazards?kind=sigmet|isigmet|gairmet relays NOAA's weather hazards as GeoJSON
// (see kyouyuu/wx/upstream: NOAA allows no cross-site requests). Stateless; a good answer is cached 5 minutes.
import {relayHazards} from 'kyouyuu/wx/upstream';

export async function onRequestGet(context: {request: Request}): Promise<Response> {
  const {status, body} = await relayHazards(new URL(context.request.url).search);
  return new Response(body, {
    status,
    headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': status === 200 ? 'public, max-age=300' : 'no-store'},
  });
}
