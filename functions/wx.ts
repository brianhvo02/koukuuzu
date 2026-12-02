// Cloudflare Pages Function: GET /wx?id=KSFO relays NOAA's METAR and TAF for one airport (see
// kyouyuu/wx/upstream for why a relay is needed). Stateless; answers are cached briefly.
import {relayWx} from 'kyouyuu/wx/upstream';

export async function onRequestGet(context: {request: Request}): Promise<Response> {
  const {status, body} = await relayWx(new URL(context.request.url).search);
  return new Response(body, {
    status,
    headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': status === 200 ? 'public, max-age=120' : 'no-store'},
  });
}
