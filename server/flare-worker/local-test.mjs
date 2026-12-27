// Local-only entrypoint for testing real Durable Object transactions without API calls.
import {Quota} from './index.mjs';
import {serve} from './service.mjs';
export {Quota};
export default {fetch(req,env){return serve(req,{...env,GEMINI_API_KEY:'mock'},async()=>Response.json({usageMetadata:{promptTokenCount:1000,totalTokenCount:1100}}));}};
