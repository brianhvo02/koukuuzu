// X-Plane v1100 .fms flight plans (the format Kouro exports) are read by the shared package, which
// holds the writer too. This keeps the app's own names for it.

export {parseFms, type FmsPlan as ParsedPlan} from 'kyouyuu/fms';
