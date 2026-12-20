# Does dropping old turns from the middle of a conversation (as truncation does)
# make Ollama re-process the rest of the prompt? Uses real messages from the series.
# Needs `ollama serve` running. Output saved in results/agents/cache-test-*.json.
import json,glob,urllib.request,time
import os
D=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'results/agents/trajectories-2026-12-19T12-41-15-258Z/')
def chat(model,msgs):
    body={'model':model,'messages':msgs,'stream':False,'think':False,'keep_alive':'30m',
          'options':{'num_ctx':16384,'temperature':0,'num_predict':1}}
    r=json.load(urllib.request.urlopen(urllib.request.Request('http://localhost:11434/api/chat',json.dumps(body).encode()),timeout=600))
    return r['prompt_eval_count'], r['prompt_eval_duration']/1e9
def clean(ms): return [{'role':m['role'],'content':m.get('content') or ''} for m in ms]
for model in ['qwen3:8b','qwen3:14b']:
    chat(model,[{'role':'user','content':'hi'}])  # load the model, clear the cache
    for name in ['qwen3-8b_full_csv-quotes_1.json','qwen3-14b_full_roman-900_2.json']:
        ms=clean(json.load(open(D+name))['trajectory']['messages'])
        base=ms[:40]                                  # a long history
        grown=ms[:42]                                 # same start, one more turn
        trunc=ms[:2]+ms[21:42]                        # start kept, middle dropped
        trunc2=ms[:2]+ms[21:44]                       # truncated history, one more turn
        chat(model,[{'role':'user','content':'unrelated '+name}])
        out=[]
        for label,m in [('cold',base),('append',grown),('after truncation',trunc),('append again',trunc2)]:
            n,s=chat(model,m); out.append(f"{label}: {n} tok evaluated in {s:.2f} s")
        print(model,name.split('_')[2],'|',' | '.join(out))
