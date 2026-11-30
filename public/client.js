const socket = io();
const $ = id => document.getElementById(id);
const screens = ["menu","lobby","game","result"];
let state = null, myId = null, roomCode = "", ready = false, mouse = {x:750,y:300};
const canvas = $("arena"), ctx = canvas.getContext("2d");
const show = name => screens.forEach(s => $(s).classList.toggle("hidden", s !== name));
const say = (el, msg) => $(el).textContent = msg;
socket.on("connect", () => { myId = socket.id; say("net","已连接"); });
socket.on("disconnect", () => say("net","连接断开"));
socket.on("connected", d => myId = d.id);
socket.on("state", s => { state=s; renderUI(); });
socket.on("roomFull", () => say("lobbyMsg","两名玩家已到齐，可以准备并开始。"));
socket.on("opponentLeft", () => say("lobbyMsg","对手已离开房间。"));
function request(event, payload) {
  return new Promise(resolve => socket.emit(event,payload,resolve));
}
$("create").onclick = async () => {
  const r = await request("createRoom",{name:$("name").value,preference:$("pref").value});
  if(r?.error) return say("menuMsg",r.error);
  roomCode=r.code; say("code",roomCode); show("lobby");
};
$("join").onclick = async () => {
  const r = await request("joinRoom",{name:$("name").value,code:$("roomCode").value});
  if(r?.error) return say("menuMsg",r.error);
  roomCode=r.code; say("code",roomCode); show("lobby");
};
$("copy").onclick = async () => { try { await navigator.clipboard.writeText(roomCode); $("copy").textContent="已复制"; } catch { $("copy").textContent=roomCode; } };
$("ready").onclick = () => { ready=!ready; socket.emit("setReady",ready); $("ready").textContent=ready?"取消准备":"准备"; };
$("start").onclick = () => socket.emit("startGame");
$("next").onclick = () => socket.emit("nextRound");
$("back").onclick = () => location.reload();

function renderUI(){
  if(!state) return;
  if(state.phase==="waiting"){
    show("lobby");
    $("players").innerHTML = "";
    state.players.forEach(p => {
      const row=document.createElement("div");
      row.textContent = `${p.name} · ${p.id===state.hostId?"房主":"玩家"} · ${p.ready?"已准备":"未准备"}`;
      $("players").appendChild(row);
    });
    $("start").disabled = !(state.hostId===myId && state.players.length===2);
    say("lobbyMsg",state.players.length===2?"两名玩家已到齐，房主可以开始。":"等待另一名玩家加入…");
  } else if(state.phase==="playing"){
    show("game");
    const me=state.players.find(p=>p.id===myId);
    say("role",me?.role==="shooter"?"你是：开枪者":"你是：躲枪者");
    say("ammo",me?.role==="shooter"?`剩余子弹：${state.ammo}`:"躲避子弹！");
    say("timer",`剩余 ${Math.max(0,Math.ceil(state.timeLeft))} 秒`);
  } else if(state.phase==="ended"){
    show("result");
    const won=state.winner===myId;
    say("resultTitle",won?"胜利！":"失败");
    say("resultText",state.reason||"本局结束");
  }
}
const keys={up:false,down:false,left:false,right:false};
function sendInput(){socket.emit("input",keys);}
window.addEventListener("keydown",e=>{
  const k=e.key.toLowerCase(), map={w:"up",arrowup:"up",s:"down",arrowdown:"down",a:"left",arrowleft:"left",d:"right",arrowright:"right"};
  if(map[k]){keys[map[k]]=true;sendInput();e.preventDefault();}
});
window.addEventListener("keyup",e=>{
  const k=e.key.toLowerCase(), map={w:"up",arrowup:"up",s:"down",arrowdown:"down",a:"left",arrowleft:"left",d:"right",arrowright:"right"};
  if(map[k]){keys[map[k]]=false;sendInput();}
});
document.querySelectorAll("[data-key]").forEach(btn=>{
  const k=btn.dataset.key;
  const on=e=>{e.preventDefault();keys[k]=true;sendInput();};
  const off=e=>{e.preventDefault();keys[k]=false;sendInput();};
  btn.addEventListener("pointerdown",on);btn.addEventListener("pointerup",off);
  btn.addEventListener("pointerleave",off);btn.addEventListener("pointercancel",off);
});
function canvasPoint(e){
  const r=canvas.getBoundingClientRect();
  return {x:(e.clientX-r.left)/r.width*1000,y:(e.clientY-r.top)/r.height*600};
}
canvas.addEventListener("pointermove",e=>mouse=canvasPoint(e));
canvas.addEventListener("pointerdown",e=>{
  mouse=canvasPoint(e);
  const me=state?.players.find(p=>p.id===myId);
  if(state?.phase==="playing" && me?.role==="shooter") socket.emit("shoot",mouse);
});
function draw(){
  requestAnimationFrame(draw);
  ctx.clearRect(0,0,1000,600);
  ctx.fillStyle="#1a2940";ctx.fillRect(0,0,500,600);
  ctx.fillStyle="#202c43";ctx.fillRect(500,0,500,600);
  for(let x=0;x<=1000;x+=50){ctx.strokeStyle="#ffffff0b";ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,600);ctx.stroke();}
  for(let y=0;y<=600;y+=50){ctx.strokeStyle="#ffffff0b";ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(1000,y);ctx.stroke();}
  ctx.fillStyle="#8a98ad";ctx.fillRect(490,0,20,600);
  for(let y=10;y<600;y+=34){ctx.fillStyle="#cbd5e1";ctx.fillRect(494,y,12,18);}
  ctx.fillStyle="#d7e2f5";ctx.font="bold 17px system-ui";ctx.textAlign="center";
  ctx.fillText("躲枪者区域",250,30);ctx.fillText("开枪者区域",750,30);
  if(!state)return;
  state.bullets.forEach(b=>{
    ctx.strokeStyle="#ffce68";ctx.lineWidth=4;ctx.beginPath();ctx.moveTo(b.x-b.vx*.025,b.y-b.vy*.025);ctx.lineTo(b.x,b.y);ctx.stroke();
    ctx.fillStyle="#fff1b8";ctx.beginPath();ctx.arc(b.x,b.y,5,0,Math.PI*2);ctx.fill();
  });
  state.players.forEach(p=>{
    ctx.fillStyle=p.role==="shooter"?"#ff8c65":"#69d6a7";
    ctx.beginPath();ctx.arc(p.x,p.y,17,0,Math.PI*2);ctx.fill();
    ctx.strokeStyle=p.id===myId?"#fff":"#0008";ctx.lineWidth=3;ctx.stroke();
    ctx.fillStyle="#fff";ctx.font="14px system-ui";ctx.fillText(p.id===myId?"你":p.name,p.x,p.y-26);
  });
  const me=state.players.find(p=>p.id===myId);
  if(me?.role==="shooter" && state.phase==="playing"){
    ctx.strokeStyle="#ffffff88";ctx.setLineDash([5,7]);ctx.beginPath();ctx.moveTo(me.x,me.y);ctx.lineTo(mouse.x,mouse.y);ctx.stroke();ctx.setLineDash([]);
  }
}
draw();
