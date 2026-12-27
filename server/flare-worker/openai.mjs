// Adapt Veena's existing action contract without giving the model access to playback.
function schema(s) {
  const out = {...s, type:s.type.toLowerCase()};
  if (s.items) out.items = schema(s.items);
  if (s.properties) {
    out.additionalProperties = false;
    out.properties = {};
    out.required = Object.keys(s.properties);
    for (const [key, field] of Object.entries(s.properties)) {
      const child = schema(field);
      if (!s.required.includes(key)) child.type = [child.type, 'null'];
      out.properties[key] = child;
    }
  }
  return out;
}

export function gptRequest(body) {
  const declarations = body.tools?.[0].functionDeclarations ??
    [{name:'respond',description:'Return the Veena response.',parameters:body.generationConfig.responseSchema}];
  const companion=` Talk like a thoughtful Indian friend sharing headphones. Match the latest language and level of familiarity. Hindi or Hinglish: everyday Hindi in Devanagari with natural English words. Prefer gentle conversational phrasing like “मन थोड़ा भारी है? कुछ सुकून वाला सुनें, या mood बदलें?” over formal narration. No forced jokes, pet names, repeated चलिए, canned enthusiasm or provider names. For English, use contractions and a relaxed cadence. Keep turns short. For missing information ask just one useful question. A short reply to your question completes the previous request; honour its constraints. Once the user chooses, act without another confirmation unless genuinely ambiguous. For playback use {song} once and never invent a result. In respond set followUp to choice when waiting for a preference or clarification, answer for an informational answer open to a follow-up, done for actions, farewells, thanks or finished conversations. Only ask a question for choice.`;
  return {
    model:'gpt-6-luna', prompt_cache_key:'veena-music-v2', store:false, reasoning:{effort:'none'}, max_output_tokens:384,
    instructions:body.systemInstruction.parts[0].text+' Use null for unspecified optional fields. Preserve explicit film years. Do not substitute a similar name. Kalo or Kaalo (2010) is the Hindi horror film about a witch targeting bus passengers. Use play:Soundtrack Kaalo only for playback requests. Never turn plot questions into playback.'+companion,
    input:body.contents[0].parts.map(p=>p.text).join('\n'),
    tools:declarations.map(({name,description,parameters})=>({
      type:'function', name, description, strict:true, parameters:schema(name==='respond'?{...parameters,
        properties:{...parameters.properties,followUp:{type:'STRING',enum:['choice','answer','done']}},
        required:[...parameters.required,'followUp']}:parameters)
    })),
    tool_choice:'required', parallel_tool_calls:false
  };
}

export function gptResult(data, request) {
  if (data.output?.some(item=>item.content?.some(part=>part.type==='refusal')))
    return {candidates:[{finishReason:'SAFETY'}]};
  if (data.status!=='completed') throw Error('Incomplete response');
  const calls=data.output.filter(item=>item.type==='function_call');
  const tool=request.tools.find(t=>t.name===calls[0]?.name);
  if (calls.length!==1 || !tool) throw Error('Unexpected action');
  const args=JSON.parse(calls[0].arguments);
  for (const [key,field] of Object.entries(tool.parameters.properties)) {
    if (Array.isArray(field.type) && args[key]===null) delete args[key];
  }
  return {candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name:tool.name,args}}]}}]};
}
