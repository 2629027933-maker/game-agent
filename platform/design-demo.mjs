// Deterministic, isolated fixtures for the guided showcase.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
export function seedDesignDemo(playtests, design, folder) {
  const marker=join(folder,".design-seeded-v1");
  if(existsSync(marker))return;
  mkdirSync(folder,{recursive:true});
  const room={statue:"room", door:"closed", plate:"unknown"};
  const hints=["找不到雕像前面那条路。","我走到雕像附近才看到入口。","墙上的线索把我带回了起点。"];
  const gates=["我拿到雕像后想原路回去，栅门已经升起来了。","我以为压力板踩过一次就会一直开着。","门关得太快，我没听出它开始回升。","回程被栅门拦住，我以为是程序出错。","我不知道压力板什么时候会松开。"];
  const wins=["把雕像放进去后，听到机关启动很有成就感。","自己发现底座形状吻合，很有意思。","分级线索给了我方向，还保留了自己解谜的感觉。"];
  for(let i=0;i<46;i++){
    const variant=i>=24, j=variant?i-24:i;
    const id="25000000-0000-4000-8000-"+String(i+1).padStart(12,"0");
    const stuck=j<(variant?3:9), find=j===(variant?3:9), slot=j===(variant?4:10);
    const held={...room,statue:"carried",plate:"triggered"}, inserted={...held,statue:"slot"}, open={...inserted,door:"open"};
    const event=(at,kind,state,detail,level)=>({at,kind,state,detail,level});
    const events=[event(0,"start",room),event(10000,"hint_requested",room,undefined,1),event(11200,"hint_shown",room,"look",1)];
    let final=room;
    if(!find){
      events.push(event(18700+j*115,"state",held), event(29800+j*130,"interact",held,stuck?"miss":"lock"));
      final=held;
      if(!stuck&&!slot){events.push(event(34400+j*130,"state",inserted), event(39400+j*130,"state",open),event(44500+j*130,"exit_crossed",open));final=open;}
    }
    const ended=final===open?45800+j*130:61000+j*230;
    events.push(event(ended,"end",final,final===open?"level_exit":"quit"));
    playtests.accept({id,map:"雕像密室",startedAt:new Date(Date.UTC(2026,11,18,13,i)).toISOString(),build:"UE 5.6 · 演示",buildId:variant?"0.8.1":"0.8.0",
      batchId:variant?"B · 警示音":"A · 原版",ruleVersion:"escape-feedback-demo",automated:false,truncated:false,events});
    if(stuck && (variant ? j<2 : j<7)) design.feedback({sessionId:id,at:37000+j*400,note:gates[j%gates.length],expected:"希望能判断栅门是否还开着。",consent:true,kind:"blocked"});
    else if(!variant && j>=9 && j<=12) design.feedback({sessionId:id,at:18200,note:hints[(j-9)%hints.length],consent:true,kind:"confused"});
    else if(j>12 && j<(variant?19:18)) design.feedback({sessionId:id,at:ended-850,note:wins[j%wins.length],consent:true,kind:"enjoyed"});
  }
  const view=design.overview();
  const a=view.cohorts.find(g=>g.build==="0.8.0"), b=view.cohorts.find(g=>g.build==="0.8.1");
  const evidence=view.receipts.filter(r=>r.scope===a.key&&r.topic==="mechanism").slice(0,3).map(r=>r.id);
  design.experiment({base:a.key,variant:b.key,topic:"mechanism", metric:"exit", status:"testing", evidence,
    title:"栅门回升前的声音预警", proposal:"保持机关时序和碰撞体一致，只新增回升前的声音预警。比较两个构建的越过出口比例，场后追问玩家何时意识到门会关闭。"});
  writeFileSync(marker,"seeded\n");
}
