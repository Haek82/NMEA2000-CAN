import { useState, useEffect, useRef } from "react";

const mockData = {
  gps: { lat: 60.1699, lon: 24.9384, fix: "3D GNSS", sats: 12, hdop: 0.8 },
  nav: { cog: 245.3, sog: 7.2, stw: 6.8, heading: 243.1, headingType: "M" },
  depth: { below: 14.2, offset: -0.5 },
  wind: { apparent: { speed: 18.4, angle: 42 }, true: { speed: 15.1, angle: 38 } },
  water: { temp: 8.3 },
  engine: [{ id: 1, rpm: 2450, coolant: 82, oil: 3.2, voltage: 14.1, fuel: 12.5 }],
  ais: [
    { mmsi:"230112233", name:"PILOT 201", type:"Pilot vessel", lat:60.1725, lon:24.9510, cog:270, sog:8.2, status:"Under way", classType:"A" },
    { mmsi:"230556677", name:"SUOMENLINNA II", type:"Passenger", lat:60.1610, lon:24.9550, cog:335, sog:9.0, status:"Under way", classType:"A" },
    { mmsi:"230987654", name:"VIKING GRACE", type:"Passenger", lat:60.1520, lon:24.9100, cog:55, sog:18.5, status:"Under way", classType:"A" },
    { mmsi:"244650789", name:"NORDICA", type:"Icebreaker", lat:60.2050, lon:24.8800, cog:190, sog:12.0, status:"Under way", classType:"A" },
    { mmsi:"211334455", name:"HANSA BERGEN", type:"Cargo", lat:60.2400, lon:24.9100, cog:195, sog:11.3, status:"Under way", classType:"A" },
    { mmsi:"230889900", name:"TERHI J", type:"Sailing", lat:60.1710, lon:24.9420, cog:180, sog:4.2, status:"Under way sailing", classType:"B" },
  ],
  status: { pgns: 48230, sentences: 127845, clients: 2, uptime: "4h 23m", heap: 142380, sdCard: true, sdSize: "14.2 MB", logFile: "2026-02-18_001.raw" },
};

// CPA/TCPA calculation
function calcCPATCPA(ownLat, ownLon, ownCog, ownSog, tgtLat, tgtLon, tgtCog, tgtSog) {
  const R = 3440.065; // Earth radius in nm
  const toRad = d => d * Math.PI / 180;
  const dLat = (tgtLat - ownLat) * 60;
  const dLon = (tgtLon - ownLon) * 60 * Math.cos(toRad((ownLat + tgtLat) / 2));
  const dist = Math.sqrt(dLat * dLat + dLon * dLon);
  const bearing = (Math.atan2(dLon, dLat) * 180 / Math.PI + 360) % 360;
  const ownVx = ownSog * Math.sin(toRad(ownCog));
  const ownVy = ownSog * Math.cos(toRad(ownCog));
  const tgtVx = tgtSog * Math.sin(toRad(tgtCog));
  const tgtVy = tgtSog * Math.cos(toRad(tgtCog));
  const relVx = tgtVx - ownVx;
  const relVy = tgtVy - ownVy;
  const relSpeed = Math.sqrt(relVx * relVx + relVy * relVy);
  const relPx = dLon;
  const relPy = dLat;
  const relV2 = relVx * relVx + relVy * relVy;
  let tcpa, cpa;
  if (relV2 < 0.0001) { tcpa = 0; cpa = dist; }
  else {
    tcpa = -(relPx * relVx + relPy * relVy) / relV2;
    const cpx = relPx + relVx * tcpa;
    const cpy = relPy + relVy * tcpa;
    cpa = Math.sqrt(cpx * cpx + cpy * cpy);
  }
  const tcpaMin = tcpa * 60;
  const relBearing = ((bearing - ownCog) + 360) % 360;
  // Aspect: are we seeing their port or starboard?
  const aspectAngle = ((bearing + 180 - tgtCog) + 360) % 360;
  const aspect = aspectAngle <= 180 ? "Port" : "Starboard";
  // Bow crossing
  let bcr = null, bct = null;
  if (Math.abs(relVx) > 0.01 || Math.abs(relVy) > 0.01) {
    const ownDir = toRad(ownCog);
    const nx = Math.sin(ownDir); const ny = Math.cos(ownDir);
    const denom = relVx * ny - relVy * nx;
    if (Math.abs(denom) > 0.001) {
      bct = (relPx * ny - relPy * nx) / denom;
      if (bct > 0) {
        const bx = relPx + relVx * bct;
        const by = relPy + relVy * bct;
        bcr = Math.sqrt(bx * bx + by * by);
        bct = bct * 60;
      } else { bcr = null; bct = null; }
    }
  }
  return { dist, bearing, relBearing, cpa, tcpa: tcpaMin, aspect, aspectAngle, relSpeed, bcr, bct };
}

function getThreat(cpa, tcpa) {
  if (tcpa < 0) return { level: "past", color: "#64748b", label: "Diverging", bg: "#64748b15" };
  if (cpa < 0.5 && tcpa < 10) return { level: "danger", color: "#ef4444", label: "DANGER", bg: "#ef444420" };
  if (cpa < 1.0 && tcpa < 20) return { level: "warning", color: "#f59e0b", label: "Warning", bg: "#f59e0b15" };
  if (cpa < 2.0 && tcpa < 30) return { level: "caution", color: "#eab308", label: "Caution", bg: "#eab30810" };
  return { level: "safe", color: "#22c55e", label: "Safe", bg: "#22c55e10" };
}

const pgnInfo = {
  129025:{ name:"Position Rapid", cat:"gps" }, 129029:{ name:"GNSS Position", cat:"gps" },
  129026:{ name:"COG/SOG Rapid", cat:"nav" }, 127250:{ name:"Heading", cat:"nav" },
  128267:{ name:"Water Depth", cat:"depth" }, 128259:{ name:"Boat Speed", cat:"nav" },
  130306:{ name:"Wind Data", cat:"wind" }, 130310:{ name:"Env Parameters", cat:"env" },
  127488:{ name:"Engine Rapid", cat:"engine" }, 127489:{ name:"Engine Dynamic", cat:"engine" },
  129038:{ name:"AIS Class A", cat:"ais" }, 129039:{ name:"AIS Class B", cat:"ais" },
  126992:{ name:"System Time", cat:"sys" }, 127508:{ name:"Battery Status", cat:"engine" },
  60928:{ name:"ISO Address Claim", cat:"sys" },
};
const catColors = { gps:"#22c55e", nav:"#3b82f6", depth:"#06b6d4", wind:"#a78bfa", env:"#38bdf8", engine:"#fb923c", ais:"#f59e0b", sys:"#64748b" };

function randomHex(n) { return Array.from({length:n},()=>Math.floor(Math.random()*256).toString(16).padStart(2,"0").toUpperCase()).join(" "); }
function makePgnEntry(ts) {
  const pgns=[129025,129029,129026,127250,128267,128259,130306,130310,127488,127489,129038,129039,126992,60928,127508];
  const pgn=pgns[Math.floor(Math.random()*pgns.length)]; const src=[0,1,2,3,22,43][Math.floor(Math.random()*6)];
  const pri=pgn>=129038?4:pgn>=128000?3:2; const len=pgn===129029?43:pgn>=129038?27:8;
  const info=pgnInfo[pgn]||{name:"Unknown",cat:"sys"};
  const decodedMap={129025:"Lat: 60.1699°N  Lon: 24.9384°E",129026:`COG: ${(Math.random()*360).toFixed(1)}°T  SOG: ${(Math.random()*12).toFixed(1)} kn`,
    128267:`Depth: ${(5+Math.random()*30).toFixed(1)} m`,130306:`AWS: ${(5+Math.random()*25).toFixed(1)} kn  AWA: ${(Math.random()*180).toFixed(0)}°`,
    127250:`Heading: ${(Math.random()*360).toFixed(1)}°M`,127488:`RPM: ${(800+Math.random()*2500).toFixed(0)}`,
    127489:`Coolant: ${(70+Math.random()*20).toFixed(0)}°C  Oil: ${(2+Math.random()*2).toFixed(1)} bar`,
    129038:`MMSI: 2309${(10000+Math.floor(Math.random()*89999))}`,129039:`MMSI: 2301${(10000+Math.floor(Math.random()*89999))} Class B`};
  return { ts, pgn, src, pri, len, raw:randomHex(Math.min(len,8))+(len>8?" ...":""), info, decoded:decodedMap[pgn]||"" };
}

const nmeaLines=["$GPGGA,121545.00,6010.1940,N,02456.3040,E,1,12,0.8,12.0,M,20.3,M,,*4A","$GPVTG,245.3,T,,M,7.2,N,13.3,K,A*2F",
  "$SDDPT,14.2,-0.5,50*6B","$WIMWV,42.0,R,18.4,N,A*15","$HCHDG,243.1,0.0,E,7.2,E*3C","!AIVDM,1,1,,A,13u@Dt002s0000000000000000000,0*5E",
  "$ERRPM,E,1,2450,,A*3B","$ERXDR,C,82.0,C,ENGINE_COOLANT#1*4D","$GPRMC,,A,,,,,7.2,245.3,,,,A*1B","$YXMTW,8.3,C*1A"];

function formatLat(v){const d=Math.floor(Math.abs(v));const m=(Math.abs(v)-d)*60;return`${d}°${m.toFixed(4)}'${v>=0?"N":"S"}`;}
function formatLon(v){const d=Math.floor(Math.abs(v));const m=(Math.abs(v)-d)*60;return`${d}°${m.toFixed(4)}'${v>=0?"E":"W"}`;}

function Gauge({label,value,unit,min,max,color="#3b82f6",icon}){
  const pct=Math.min(100,Math.max(0,((value-min)/(max-min))*100));
  return(<div style={{background:"#1e293b",borderRadius:12,padding:"14px 16px"}}>
    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
      <span style={{color:"#94a3b8",fontSize:12,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>{icon} {label}</span>
      <span style={{color:"#94a3b8",fontSize:11}}>{unit}</span></div>
    <div style={{fontSize:28,fontWeight:700,color:"#f1f5f9",fontFamily:"monospace"}}>{typeof value==="number"?value.toFixed(1):value}</div>
    <div style={{background:"#0f172a",borderRadius:4,height:6,overflow:"hidden"}}>
      <div style={{width:`${pct}%`,height:"100%",background:color,borderRadius:4,transition:"width 0.5s"}}/></div></div>);
}
function StatCard({label,value,sub,color="#3b82f6"}){
  return(<div style={{background:"#1e293b",borderRadius:12,padding:"14px 16px",borderLeft:`3px solid ${color}`}}>
    <div style={{color:"#94a3b8",fontSize:11,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>{label}</div>
    <div style={{fontSize:22,fontWeight:700,color:"#f1f5f9",marginTop:4,fontFamily:"monospace"}}>{value}</div>
    {sub&&<div style={{color:"#64748b",fontSize:11,marginTop:2}}>{sub}</div>}</div>);
}

export default function Dashboard() {
  const [tab,setTab]=useState("ais");
  const [liveLog,setLiveLog]=useState([...nmeaLines]);
  const [pgnLog,setPgnLog]=useState(()=>Array.from({length:20},(_,i)=>makePgnEntry(new Date(Date.now()-(20-i)*200).toISOString().substr(11,12))));
  const [pgnPaused,setPgnPaused]=useState(false);
  const [pgnFilter,setPgnFilter]=useState("all");
  const [pgnSearch,setPgnSearch]=useState("");
  const [showDecoded,setShowDecoded]=useState(true);
  const [aisSort,setAisSort]=useState("threat");
  const [aisExpanded,setAisExpanded]=useState(null);
  const [alarmSettings,setAlarmSettings]=useState({cpaDanger:0.5,tcpaDanger:10,cpaWarn:1.0,tcpaWarn:20,cpaCaution:2.0,tcpaCaution:30,soundEnabled:true});
  const [showAlarmSettings,setShowAlarmSettings]=useState(false);
  const pgnRef=useRef(null);
  const d=mockData;

  // Calculate CPA/TCPA for all AIS targets
  const aisWithCpa = d.ais.map(a => {
    const calc = calcCPATCPA(d.gps.lat, d.gps.lon, d.nav.cog, d.nav.sog, a.lat, a.lon, a.cog, a.sog);
    const threat = getThreat(calc.cpa, calc.tcpa);
    return { ...a, ...calc, threat };
  });

  const sortedAis = [...aisWithCpa].sort((a,b) => {
    if (aisSort==="threat") {
      const order={danger:0,warning:1,caution:2,safe:3,past:4};
      const d = (order[a.threat.level]||5)-(order[b.threat.level]||5);
      if (d!==0) return d;
      return a.tcpa - b.tcpa;
    }
    if (aisSort==="dist") return a.dist-b.dist;
    if (aisSort==="cpa") return a.cpa-b.cpa;
    if (aisSort==="tcpa") return a.tcpa-b.tcpa;
    if (aisSort==="name") return a.name.localeCompare(b.name);
    return 0;
  });

  const dangerCount = aisWithCpa.filter(a=>a.threat.level==="danger").length;
  const warnCount = aisWithCpa.filter(a=>a.threat.level==="warning").length;

  useEffect(()=>{
    const iv=setInterval(()=>{
      if(!pgnPaused) setPgnLog(p=>{const ts=new Date().toISOString().substr(11,12);return[...p,...Array.from({length:2+Math.floor(Math.random()*3)},()=>makePgnEntry(ts))].slice(-200);});
      setLiveLog(p=>[...p,nmeaLines[Math.floor(Math.random()*nmeaLines.length)]].slice(-50));
    },600);return()=>clearInterval(iv);
  },[pgnPaused]);

  useEffect(()=>{if(pgnRef.current&&!pgnPaused)pgnRef.current.scrollTop=pgnRef.current.scrollHeight;},[pgnLog,pgnPaused]);

  const filteredPgn=pgnLog.filter(e=>{
    if(pgnFilter!=="all"&&e.info.cat!==pgnFilter)return false;
    if(pgnSearch&&!String(e.pgn).includes(pgnSearch)&&!e.info.name.toLowerCase().includes(pgnSearch.toLowerCase()))return false;
    return true;
  });
  const pgnStats={};pgnLog.forEach(e=>{pgnStats[e.pgn]=(pgnStats[e.pgn]||0)+1;});

  const sdFiles=[
    {name:"2026-02-18_001.raw",size:"14.2 MB",lines:482300,duration:"4h 23m",active:true},
    {name:"2026-02-17_002.raw",size:"38.7 MB",lines:1284500,duration:"11h 45m",active:false},
    {name:"2026-02-17_001.raw",size:"22.1 MB",lines:731200,duration:"6h 12m",active:false},
  ];

  const tabs=[
    {id:"instruments",label:"🧭 Instruments"},
    {id:"ais",label:`🚢 AIS${dangerCount>0?` (${dangerCount}⚠)`:""}`},
    {id:"engine",label:"⚙️ Engine"},
    {id:"pgn",label:"📦 Raw PGN"},
    {id:"log",label:"📋 NMEA 0183"},
    {id:"sd",label:"💾 SD Log"},
    {id:"status",label:"📡 System"},
  ];

  return (
    <div style={{background:"#0f172a",minHeight:"100vh",color:"#f1f5f9",fontFamily:"-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif"}}>
      {/* Alarm banner */}
      {dangerCount>0&&(
        <div style={{background:"linear-gradient(90deg,#ef444440,#ef444420)",borderBottom:"1px solid #ef4444",padding:"8px 20px",display:"flex",alignItems:"center",gap:10,animation:"pulse 2s infinite"}}>
          <span style={{fontSize:20}}>🔴</span>
          <span style={{fontWeight:700,color:"#ef4444",fontSize:14}}>COLLISION WARNING — {dangerCount} target{dangerCount>1?"s":""} with CPA &lt; 0.5nm</span>
        </div>
      )}

      {/* Header */}
      <div style={{background:"linear-gradient(135deg,#1e3a5f 0%,#0f172a 100%)",padding:"16px 20px",borderBottom:"1px solid #1e293b",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div>
          <div style={{fontSize:18,fontWeight:700}}>⛵ NMEA2000 WiFi Gateway</div>
          <div style={{fontSize:11,color:"#64748b",marginTop:2}}>T-CAN485 • 192.168.4.1 • Up {d.status.uptime}</div>
        </div>
        <div style={{display:"flex",alignItems:"center",gap:12}}>
          {dangerCount>0&&<span style={{background:"#ef4444",color:"#fff",padding:"2px 10px",borderRadius:12,fontSize:11,fontWeight:700}}>⚠ {dangerCount}</span>}
          {warnCount>0&&<span style={{background:"#f59e0b",color:"#000",padding:"2px 10px",borderRadius:12,fontSize:11,fontWeight:700}}>{warnCount}</span>}
          <div style={{width:8,height:8,borderRadius:"50%",background:"#22c55e",boxShadow:"0 0 8px #22c55e88"}}/>
          <span style={{fontSize:12,color:"#22c55e"}}>Online</span>
        </div>
      </div>

      {/* Tabs */}
      <div style={{display:"flex",gap:2,padding:"8px 12px",overflowX:"auto",borderBottom:"1px solid #1e293b"}}>
        {tabs.map(t=>(
          <button key={t.id} onClick={()=>setTab(t.id)} style={{
            padding:"8px 14px",borderRadius:8,border:"none",cursor:"pointer",
            background:tab===t.id?"#3b82f6":"transparent",
            color:tab===t.id?"#fff":"#94a3b8",fontSize:13,fontWeight:600,whiteSpace:"nowrap"
          }}>{t.label}</button>
        ))}
      </div>

      <div style={{padding:"16px 12px",maxWidth:960,margin:"0 auto"}}>

        {/* INSTRUMENTS */}
        {tab==="instruments"&&(
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div style={{background:"#1e293b",borderRadius:12,padding:16}}>
              <div style={{color:"#94a3b8",fontSize:12,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>📍 GPS Position</div>
              <div style={{display:"flex",justifyContent:"space-between",flexWrap:"wrap",gap:8}}>
                <div>
                  <div style={{fontSize:22,fontWeight:700,fontFamily:"monospace"}}>{formatLat(d.gps.lat)}</div>
                  <div style={{fontSize:22,fontWeight:700,fontFamily:"monospace"}}>{formatLon(d.gps.lon)}</div>
                </div>
                <div style={{display:"flex",gap:16,alignItems:"center"}}>
                  {[["Fix",d.gps.fix,"#22c55e"],["Sats",d.gps.sats],["HDOP",d.gps.hdop]].map(([l,v,c])=>(
                    <div key={l} style={{textAlign:"center"}}><div style={{fontSize:11,color:"#64748b"}}>{l}</div><div style={{fontSize:14,fontWeight:600,color:c||"#f1f5f9"}}>{v}</div></div>
                  ))}
                </div>
              </div>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
              <Gauge label="COG" value={d.nav.cog} unit="°T" min={0} max={360} color="#f59e0b" icon="🧭"/>
              <Gauge label="SOG" value={d.nav.sog} unit="kn" min={0} max={20} color="#3b82f6" icon="💨"/>
              <Gauge label="STW" value={d.nav.stw} unit="kn" min={0} max={20} color="#06b6d4" icon="🌊"/>
              <Gauge label="HDG" value={d.nav.heading} unit={`°${d.nav.headingType}`} min={0} max={360} color="#8b5cf6" icon="🔄"/>
            </div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
              <Gauge label="Depth" value={d.depth.below} unit="m" min={0} max={100} color="#ef4444" icon="⚓"/>
              <Gauge label="AWA" value={d.wind.apparent.angle} unit="°" min={0} max={180} color="#10b981" icon="🎐"/>
              <Gauge label="AWS" value={d.wind.apparent.speed} unit="kn" min={0} max={50} color="#10b981" icon="💨"/>
              <Gauge label="Water" value={d.water.temp} unit="°C" min={0} max={30} color="#06b6d4" icon="🌡"/>
            </div>
          </div>
        )}

        {/* AIS WITH CPA/TCPA */}
        {tab==="ais"&&(
          <div style={{display:"flex",flexDirection:"column",gap:12}}>
            {/* AIS toolbar */}
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}>
              <div style={{display:"flex",alignItems:"center",gap:12}}>
                <span style={{color:"#94a3b8",fontSize:12}}>{aisWithCpa.length} targets tracked</span>
                <div style={{display:"flex",gap:4}}>
                  {[{l:"danger",c:"#ef4444",n:dangerCount},{l:"warn",c:"#f59e0b",n:warnCount},{l:"caution",c:"#eab308",n:aisWithCpa.filter(a=>a.threat.level==="caution").length}].filter(x=>x.n>0).map(x=>(
                    <span key={x.l} style={{background:`${x.c}22`,color:x.c,padding:"2px 8px",borderRadius:4,fontSize:11,fontWeight:700}}>{x.n} {x.l}</span>
                  ))}
                </div>
              </div>
              <div style={{display:"flex",gap:6,alignItems:"center"}}>
                <span style={{color:"#64748b",fontSize:11}}>Sort:</span>
                {[["threat","Threat"],["dist","Distance"],["cpa","CPA"],["tcpa","TCPA"],["name","Name"]].map(([v,l])=>(
                  <button key={v} onClick={()=>setAisSort(v)} style={{
                    padding:"4px 10px",borderRadius:6,border:"none",cursor:"pointer",fontSize:11,fontWeight:600,
                    background:aisSort===v?"#3b82f6":"#1e293b",color:aisSort===v?"#fff":"#94a3b8"
                  }}>{l}</button>
                ))}
                <button onClick={()=>setShowAlarmSettings(!showAlarmSettings)} style={{
                  padding:"4px 10px",borderRadius:6,border:"1px solid #334155",cursor:"pointer",fontSize:11,
                  background:showAlarmSettings?"#334155":"transparent",color:"#94a3b8",marginLeft:4
                }}>⚙ Alarms</button>
              </div>
            </div>

            {/* Alarm settings panel */}
            {showAlarmSettings&&(
              <div style={{background:"#1e293b",borderRadius:12,padding:14,border:"1px solid #334155"}}>
                <div style={{color:"#94a3b8",fontSize:11,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>⚙ Alarm Thresholds</div>
                <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(200px,1fr))",gap:12}}>
                  {[
                    {label:"🔴 Danger",cpak:"cpaDanger",tcpak:"tcpaDanger",color:"#ef4444"},
                    {label:"🟠 Warning",cpak:"cpaWarn",tcpak:"tcpaWarn",color:"#f59e0b"},
                    {label:"🟡 Caution",cpak:"cpaCaution",tcpak:"tcpaCaution",color:"#eab308"},
                  ].map(a=>(
                    <div key={a.cpak} style={{background:"#0f172a",borderRadius:8,padding:10,borderLeft:`3px solid ${a.color}`}}>
                      <div style={{fontSize:12,fontWeight:600,color:a.color,marginBottom:6}}>{a.label}</div>
                      <div style={{display:"flex",gap:8,fontSize:12}}>
                        <div>
                          <span style={{color:"#64748b"}}>CPA &lt; </span>
                          <span style={{color:"#f1f5f9",fontWeight:700,fontFamily:"monospace"}}>{alarmSettings[a.cpak]} nm</span>
                        </div>
                        <div>
                          <span style={{color:"#64748b"}}>TCPA &lt; </span>
                          <span style={{color:"#f1f5f9",fontWeight:700,fontFamily:"monospace"}}>{alarmSettings[a.tcpak]} min</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{marginTop:8,fontSize:11,color:"#64748b"}}>
                  🔊 Sound alerts: <span style={{color:"#22c55e",fontWeight:600}}>Enabled</span> • Thresholds configurable via firmware settings
                </div>
              </div>
            )}

            {/* AIS target list */}
            {sortedAis.map((a,i)=>(
              <div key={a.mmsi} style={{background:a.threat.bg,border:`1px solid ${a.threat.color}33`,borderRadius:12,overflow:"hidden"}}>
                {/* Main row */}
                <div onClick={()=>setAisExpanded(aisExpanded===a.mmsi?null:a.mmsi)}
                  style={{padding:14,cursor:"pointer",display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}>
                  <div style={{minWidth:160}}>
                    <div style={{display:"flex",alignItems:"center",gap:8}}>
                      <span style={{fontWeight:700,fontSize:15}}>{a.name}</span>
                      <span style={{background:a.threat.color,color:a.threat.level==="safe"||a.threat.level==="past"?"#000":"#fff",
                        padding:"1px 8px",borderRadius:4,fontSize:10,fontWeight:700}}>{a.threat.label}</span>
                      <span style={{background:"#334155",color:"#94a3b8",padding:"1px 6px",borderRadius:4,fontSize:10}}>Class {a.classType}</span>
                    </div>
                    <div style={{color:"#64748b",fontSize:12,marginTop:2}}>MMSI: {a.mmsi} • {a.type}</div>
                  </div>
                  <div style={{display:"flex",gap:14,flexWrap:"wrap",alignItems:"center"}}>
                    {/* CPA - prominent */}
                    <div style={{textAlign:"center",minWidth:60}}>
                      <div style={{fontSize:10,color:"#64748b",fontWeight:600}}>CPA</div>
                      <div style={{fontSize:20,fontWeight:800,fontFamily:"monospace",color:a.threat.color}}>{a.cpa.toFixed(2)}<span style={{fontSize:11,fontWeight:400}}> nm</span></div>
                    </div>
                    {/* TCPA */}
                    <div style={{textAlign:"center",minWidth:55}}>
                      <div style={{fontSize:10,color:"#64748b",fontWeight:600}}>TCPA</div>
                      <div style={{fontSize:20,fontWeight:800,fontFamily:"monospace",color:a.tcpa<0?"#64748b":a.threat.color}}>
                        {a.tcpa<0?"--":`${a.tcpa.toFixed(1)}`}<span style={{fontSize:11,fontWeight:400}}>{a.tcpa<0?"":" min"}</span>
                      </div>
                    </div>
                    <div style={{width:1,height:30,background:"#334155"}}/>
                    {[["DIST",`${a.dist.toFixed(1)}`,`nm`],["BRG",`${a.bearing.toFixed(0)}`,`°`],["SOG",`${a.sog.toFixed(1)}`,`kn`]].map(([l,v,u])=>(
                      <div key={l} style={{textAlign:"center"}}>
                        <div style={{fontSize:10,color:"#64748b"}}>{l}</div>
                        <div style={{fontSize:14,fontWeight:700,fontFamily:"monospace"}}>{v}<span style={{fontSize:10,fontWeight:400,color:"#64748b"}}>{u}</span></div>
                      </div>
                    ))}
                    <span style={{color:"#475569",fontSize:16}}>{aisExpanded===a.mmsi?"▲":"▼"}</span>
                  </div>
                </div>

                {/* Expanded detail panel */}
                {aisExpanded===a.mmsi&&(
                  <div style={{borderTop:`1px solid ${a.threat.color}22`,background:"#0f172a44",padding:14}}>
                    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:12}}>
                      {/* Position */}
                      <div style={{background:"#1e293b",borderRadius:8,padding:10}}>
                        <div style={{fontSize:10,color:"#64748b",fontWeight:600,textTransform:"uppercase",marginBottom:4}}>Position</div>
                        <div style={{fontFamily:"monospace",fontSize:12}}>{formatLat(a.lat)}</div>
                        <div style={{fontFamily:"monospace",fontSize:12}}>{formatLon(a.lon)}</div>
                      </div>
                      {/* Navigation */}
                      <div style={{background:"#1e293b",borderRadius:8,padding:10}}>
                        <div style={{fontSize:10,color:"#64748b",fontWeight:600,textTransform:"uppercase",marginBottom:4}}>Navigation</div>
                        <div style={{fontSize:12}}>COG: <span style={{fontWeight:700}}>{a.cog}°</span></div>
                        <div style={{fontSize:12}}>SOG: <span style={{fontWeight:700}}>{a.sog} kn</span></div>
                        <div style={{fontSize:12}}>Status: <span style={{fontWeight:700}}>{a.status}</span></div>
                      </div>
                      {/* Relative */}
                      <div style={{background:"#1e293b",borderRadius:8,padding:10}}>
                        <div style={{fontSize:10,color:"#64748b",fontWeight:600,textTransform:"uppercase",marginBottom:4}}>Relative</div>
                        <div style={{fontSize:12}}>Bearing: <span style={{fontWeight:700}}>{a.bearing.toFixed(1)}° T</span></div>
                        <div style={{fontSize:12}}>Rel Bearing: <span style={{fontWeight:700}}>{a.relBearing.toFixed(1)}°</span></div>
                        <div style={{fontSize:12}}>Closing: <span style={{fontWeight:700}}>{a.relSpeed.toFixed(1)} kn</span></div>
                      </div>
                      {/* CPA Detail */}
                      <div style={{background:"#1e293b",borderRadius:8,padding:10,borderLeft:`3px solid ${a.threat.color}`}}>
                        <div style={{fontSize:10,color:"#64748b",fontWeight:600,textTransform:"uppercase",marginBottom:4}}>Closest Approach</div>
                        <div style={{fontSize:12}}>CPA: <span style={{fontWeight:700,color:a.threat.color}}>{a.cpa.toFixed(3)} nm</span></div>
                        <div style={{fontSize:12}}>TCPA: <span style={{fontWeight:700,color:a.tcpa<0?"#64748b":a.threat.color}}>{a.tcpa<0?"Diverging":`${a.tcpa.toFixed(1)} min`}</span></div>
                        <div style={{fontSize:12}}>Aspect: <span style={{fontWeight:700}}>{a.aspect} ({a.aspectAngle.toFixed(0)}°)</span></div>
                      </div>
                      {/* Bow Crossing */}
                      <div style={{background:"#1e293b",borderRadius:8,padding:10}}>
                        <div style={{fontSize:10,color:"#64748b",fontWeight:600,textTransform:"uppercase",marginBottom:4}}>Bow Crossing</div>
                        {a.bcr!==null?(
                          <>
                            <div style={{fontSize:12}}>BCR: <span style={{fontWeight:700}}>{a.bcr.toFixed(2)} nm</span></div>
                            <div style={{fontSize:12}}>BCT: <span style={{fontWeight:700}}>{a.bct.toFixed(1)} min</span></div>
                          </>
                        ):(
                          <div style={{fontSize:12,color:"#64748b"}}>Not crossing bow</div>
                        )}
                      </div>
                      {/* Threat Assessment */}
                      <div style={{background:"#1e293b",borderRadius:8,padding:10}}>
                        <div style={{fontSize:10,color:"#64748b",fontWeight:600,textTransform:"uppercase",marginBottom:4}}>Assessment</div>
                        <div style={{fontSize:14,fontWeight:700,color:a.threat.color}}>{a.threat.label}</div>
                        <div style={{fontSize:11,color:"#94a3b8",marginTop:4}}>
                          {a.threat.level==="danger"?"Immediate risk — take action now":
                           a.threat.level==="warning"?"Close approach — monitor closely":
                           a.threat.level==="caution"?"Moderate risk — maintain watch":
                           a.threat.level==="past"?"Target is moving away":
                           "No collision risk at current courses"}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            ))}

            <div style={{color:"#475569",fontSize:11,fontStyle:"italic",textAlign:"center",padding:8}}>
              ⚠ CPA/TCPA is an aid to navigation only. Assumes constant course and speed. Always maintain proper lookout per COLREGS.
            </div>
          </div>
        )}

        {/* ENGINE */}
        {tab==="engine"&&(
          <div>{d.engine.map((e,i)=>(<div key={i}>
            <div style={{color:"#94a3b8",fontSize:12,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:10}}>⚙️ Engine #{e.id}</div>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
              <Gauge label="RPM" value={e.rpm} unit="rpm" min={0} max={4000} color="#f59e0b" icon="🔄"/>
              <Gauge label="Coolant" value={e.coolant} unit="°C" min={0} max={120} color={e.coolant>100?"#ef4444":"#22c55e"} icon="🌡"/>
              <Gauge label="Oil" value={e.oil} unit="bar" min={0} max={6} color={e.oil<1?"#ef4444":"#22c55e"} icon="🛢"/>
              <Gauge label="Voltage" value={e.voltage} unit="V" min={10} max={16} color={e.voltage<12?"#ef4444":"#22c55e"} icon="⚡"/>
              <Gauge label="Fuel" value={e.fuel} unit="L/h" min={0} max={50} color="#3b82f6" icon="⛽"/>
            </div></div>))}</div>
        )}

        {/* RAW PGN */}
        {tab==="pgn"&&(
          <div style={{display:"flex",flexDirection:"column",gap:12}}>
            <div style={{display:"flex",gap:8,flexWrap:"wrap",alignItems:"center"}}>
              <input placeholder="Filter PGN# or name..." value={pgnSearch} onChange={e=>setPgnSearch(e.target.value)}
                style={{background:"#1e293b",border:"1px solid #334155",borderRadius:8,padding:"6px 12px",color:"#f1f5f9",fontSize:13,width:180,outline:"none"}}/>
              <select value={pgnFilter} onChange={e=>setPgnFilter(e.target.value)}
                style={{background:"#1e293b",border:"1px solid #334155",borderRadius:8,padding:"6px 10px",color:"#f1f5f9",fontSize:13,outline:"none"}}>
                <option value="all">All</option><option value="gps">GPS</option><option value="nav">Nav</option>
                <option value="depth">Depth</option><option value="wind">Wind</option><option value="engine">Engine</option>
                <option value="ais">AIS</option><option value="sys">System</option>
              </select>
              <button onClick={()=>setShowDecoded(!showDecoded)} style={{background:showDecoded?"#3b82f6":"#1e293b",border:"1px solid #334155",
                borderRadius:8,padding:"6px 12px",color:"#f1f5f9",fontSize:12,cursor:"pointer"}}>{showDecoded?"✓ Decoded":"Raw Only"}</button>
              <div style={{flex:1}}/>
              <button onClick={()=>setPgnPaused(!pgnPaused)} style={{background:pgnPaused?"#f59e0b":"#1e293b",border:"1px solid #334155",
                borderRadius:8,padding:"6px 14px",color:pgnPaused?"#000":"#f1f5f9",fontSize:12,fontWeight:600,cursor:"pointer"}}>{pgnPaused?"▶ Resume":"⏸ Pause"}</button>
              <span style={{color:"#64748b",fontSize:11}}>{filteredPgn.length} msgs</span>
            </div>
            <div style={{background:"#1e293b",borderRadius:12,padding:14}}>
              <div style={{color:"#94a3b8",fontSize:11,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:8}}>PGN Activity</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
                {Object.entries(pgnStats).sort((a,b)=>b[1]-a[1]).map(([pgn,cnt])=>{
                  const info=pgnInfo[pgn]||{name:"Unknown",cat:"sys"};const col=catColors[info.cat]||"#64748b";
                  return(<button key={pgn} onClick={()=>{setPgnSearch(pgn);setPgnFilter("all");}} style={{
                    background:"#0f172a",padding:"4px 10px",borderRadius:6,border:`1px solid ${col}44`,fontSize:11,color:col,cursor:"pointer",display:"flex",gap:6,alignItems:"center"
                  }}><span style={{fontWeight:700}}>{pgn}</span><span style={{color:"#64748b"}}>{info.name}</span>
                    <span style={{background:`${col}22`,color:col,borderRadius:4,padding:"1px 5px",fontSize:10,fontWeight:700}}>{cnt}</span></button>);
                })}
              </div>
            </div>
            <div ref={pgnRef} style={{background:"#020617",borderRadius:12,border:"1px solid #1e293b",maxHeight:400,overflowY:"auto",fontSize:12,fontFamily:"monospace"}}>
              <div style={{display:"grid",gridTemplateColumns:"90px 65px 30px 30px 40px 1fr",gap:8,padding:"8px 12px",
                background:"#0f172a",borderBottom:"1px solid #1e293b",position:"sticky",top:0,zIndex:1,
                color:"#64748b",fontSize:10,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>
                <span>Time</span><span>PGN</span><span>Src</span><span>Pri</span><span>Len</span><span>Data</span>
              </div>
              {filteredPgn.map((e,i)=>{const col=catColors[e.info.cat]||"#64748b";
                return(<div key={i}>
                  <div style={{display:"grid",gridTemplateColumns:"90px 65px 30px 30px 40px 1fr",gap:8,padding:"4px 12px",
                    borderBottom:"1px solid #1e293b11",background:i%2===0?"transparent":"#0f172a22"}}>
                    <span style={{color:"#475569"}}>{e.ts}</span><span style={{color:col,fontWeight:700}}>{e.pgn}</span>
                    <span style={{color:"#94a3b8"}}>{e.src}</span><span style={{color:"#94a3b8"}}>{e.pri}</span>
                    <span style={{color:"#94a3b8"}}>{e.len}</span><span style={{color:"#cbd5e1"}}>{e.raw}</span>
                  </div>
                  {showDecoded&&e.decoded&&(<div style={{padding:"2px 12px 6px 90px",color:col,fontSize:11,opacity:0.8}}>
                    ↳ <span style={{color:"#64748b"}}>{e.info.name}:</span> {e.decoded}</div>)}
                </div>);})}
            </div>
          </div>
        )}

        {/* NMEA 0183 */}
        {tab==="log"&&(
          <div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
              <span style={{color:"#94a3b8",fontSize:12}}>Live NMEA 0183 output</span>
              <div style={{display:"flex",alignItems:"center",gap:6}}><div style={{width:6,height:6,borderRadius:"50%",background:"#22c55e"}}/><span style={{color:"#22c55e",fontSize:11}}>Streaming</span></div>
            </div>
            <div style={{background:"#020617",borderRadius:12,padding:14,fontFamily:"monospace",fontSize:11,lineHeight:1.7,maxHeight:420,overflowY:"auto",border:"1px solid #1e293b"}}>
              {liveLog.map((line,i)=>(<div key={i} style={{color:line.startsWith("!AI")?"#f59e0b":line.startsWith("$GP")?"#22c55e":
                line.startsWith("$SD")?"#06b6d4":line.startsWith("$WI")?"#a78bfa":line.startsWith("$ER")?"#fb923c":line.startsWith("$HC")?"#8b5cf6":"#94a3b8",
                opacity:i<liveLog.length-5?0.6:1}}><span style={{color:"#334155",marginRight:8}}>{String(i+1).padStart(3,"0")}</span>{line}</div>))}
            </div>
          </div>
        )}

        {/* SD LOG */}
        {tab==="sd"&&(
          <div style={{display:"flex",flexDirection:"column",gap:12}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div><div style={{color:"#94a3b8",fontSize:12,fontWeight:600,textTransform:"uppercase",letterSpacing:1}}>💾 SD Card Log Files</div>
                <div style={{color:"#64748b",fontSize:11,marginTop:2}}>Actisense RAW • CANboat / SignalK compatible</div></div>
              <div style={{textAlign:"right"}}><div style={{fontSize:14,fontWeight:700,color:"#22c55e"}}>SD Mounted</div></div>
            </div>
            {sdFiles.map((f,i)=>(<div key={i} style={{background:"#1e293b",borderRadius:12,padding:14,
              borderLeft:f.active?"3px solid #22c55e":"3px solid transparent",display:"flex",justifyContent:"space-between",alignItems:"center",flexWrap:"wrap",gap:8}}>
              <div><div style={{fontWeight:700,fontSize:14,fontFamily:"monospace",display:"flex",alignItems:"center",gap:8}}>{f.name}
                {f.active&&<span style={{background:"#22c55e22",color:"#22c55e",fontSize:10,padding:"2px 8px",borderRadius:4,fontWeight:600}}>● REC</span>}</div>
                <div style={{color:"#64748b",fontSize:12,marginTop:2}}>{f.lines.toLocaleString()} PGNs • {f.duration}</div></div>
              <div style={{display:"flex",gap:8,alignItems:"center"}}>
                <span style={{fontFamily:"monospace",color:"#94a3b8",fontSize:14,fontWeight:600}}>{f.size}</span>
                <button style={{background:"#3b82f6",border:"none",borderRadius:8,padding:"6px 14px",color:"#fff",fontSize:12,fontWeight:600,cursor:"pointer"}}>⬇ Download</button>
                {!f.active&&<button style={{background:"transparent",border:"1px solid #ef4444",borderRadius:8,padding:"6px 14px",color:"#ef4444",fontSize:12,fontWeight:600,cursor:"pointer"}}>🗑</button>}
              </div></div>))}
          </div>
        )}

        {/* SYSTEM */}
        {tab==="status"&&(
          <div style={{display:"flex",flexDirection:"column",gap:16}}>
            <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
              <StatCard label="PGNs Received" value={d.status.pgns.toLocaleString()} color="#3b82f6"/>
              <StatCard label="0183 Sent" value={d.status.sentences.toLocaleString()} color="#22c55e"/>
              <StatCard label="TCP Clients" value={d.status.clients} sub="Max: 4" color="#f59e0b"/>
              <StatCard label="Uptime" value={d.status.uptime} color="#8b5cf6"/>
              <StatCard label="Free Heap" value={`${(d.status.heap/1024).toFixed(0)} KB`} color="#06b6d4"/>
              <StatCard label="AIS Targets" value={aisWithCpa.length} sub={`${dangerCount} danger, ${warnCount} warning`} color="#f59e0b"/>
            </div>
            <div style={{background:"#1e293b",borderRadius:12,padding:16}}>
              <div style={{color:"#94a3b8",fontSize:12,fontWeight:600,textTransform:"uppercase",letterSpacing:1,marginBottom:12}}>📡 Network</div>
              <div style={{display:"grid",gridTemplateColumns:"auto 1fr",gap:"6px 16px",fontSize:13}}>
                {[["SSID","Boat_Gateway"],["AP IP","192.168.4.1"],["TCP","10110"],["Web","80"],["CAN","● 250 kbit/s"],["Board","LILYGO T-CAN485"],["FW","v1.0.0"]].map(([l,v])=>(
                  <div key={l} style={{display:"contents"}}><span style={{color:"#64748b"}}>{l}</span>
                    <span style={{fontFamily:"monospace",color:v.startsWith("●")?"#22c55e":"#f1f5f9"}}>{v}</span></div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
