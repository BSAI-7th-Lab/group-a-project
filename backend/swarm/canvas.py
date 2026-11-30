"""Live Swarm Canvas HTML generator.

Generates a standalone, interactive HTML5 Canvas visualization:
- Floorplan nodes (kitchen pass, bar, entrance, tables)
- Glowing tasks at tables (red pulse for urgent hot-food, amber for bills, cyan for drinks)
- Animated waiter avatars moving along real paths
- Live convergence curve HUD showing gBest fitness dropping over iterations
- Play/Pause/Next-Tick controls, zero dependencies (pure modern JS/CSS in 1 file).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, Optional

from .dummy import make_floorplan
from .floorplan import Floorplan
from .simulation import RushHourSimulation


def generate_live_canvas_html(
    simulation_data: Dict[str, Any],
    floorplan: Floorplan,
    output_html_path: str = "swarm_canvas.html",
):
    """Render an interactive HTML canvas file using simulation telemetry."""
    fp_dict = {
        "sec_per_m": floorplan.sec_per_m,
        "nodes": [{"id": nid, "x": floorplan.nodes[nid][0], "y": floorplan.nodes[nid][1]} for nid in floorplan.ids],
    }

    html_content = f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SwarmDining — Live Floor & Swarm Canvas</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{
      background: #0f172a;
      color: #f8fafc;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      overflow: hidden;
      display: flex;
      flex-direction: column;
      height: 100vh;
    }}
    header {{
      background: #1e293b;
      padding: 12px 24px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-bottom: 1px solid #334155;
    }}
    header h1 {{ font-size: 1.25rem; font-weight: 700; color: #38bdf8; display: flex; align-items: center; gap: 8px; }}
    .badge {{ background: #0369a1; color: #e0f2fe; padding: 2px 8px; border-radius: 9999px; font-size: 0.75rem; }}
    .controls {{ display: flex; gap: 12px; align-items: center; }}
    button {{
      background: #2563eb; color: #fff; border: none; padding: 8px 16px; border-radius: 6px;
      cursor: pointer; font-weight: 600; font-size: 0.85rem; transition: background 0.15s;
    }}
    button:hover {{ background: #1d4ed8; }}
    button.secondary {{ background: #334155; }}
    button.secondary:hover {{ background: #475569; }}
    .main-container {{ display: flex; flex: 1; height: calc(100vh - 60px); }}
    #canvas-container {{ flex: 1; position: relative; background: radial-gradient(circle at center, #1e293b 0%, #0f172a 100%); }}
    canvas {{ display: block; width: 100%; height: 100%; }}
    #sidebar {{
      width: 340px; background: #1e293b; border-left: 1px solid #334155;
      padding: 16px; display: flex; flex-direction: column; gap: 16px; overflow-y: auto;
    }}
    .panel {{ background: #0f172a; border-radius: 8px; padding: 14px; border: 1px solid #334155; }}
    .panel h2 {{ font-size: 0.85rem; text-transform: uppercase; letter-spacing: 0.05em; color: #94a3b8; margin-bottom: 8px; }}
    .metric-row {{ display: flex; justify-content: space-between; margin-bottom: 6px; font-size: 0.9rem; }}
    .metric-val {{ font-weight: 700; color: #38bdf8; }}
    .pulse-legend {{ display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; font-size: 0.75rem; }}
    .legend-item {{ display: flex; align-items: center; gap: 4px; }}
    .dot {{ width: 10px; height: 10px; border-radius: 50%; }}
    .dot.hot {{ background: #ef4444; box-shadow: 0 0 6px #ef4444; }}
    .dot.bill {{ background: #f59e0b; box-shadow: 0 0 6px #f59e0b; }}
    .dot.drink {{ background: #06b6d4; box-shadow: 0 0 6px #06b6d4; }}
    .dot.waiter {{ background: #10b981; box-shadow: 0 0 8px #10b981; }}
  </style>
</head>
<body>
  <header>
    <h1>SwarmDining <span class="badge">PSO Floor Dispatch Live</span></h1>
    <div class="controls">
      <button id="btn-play-pause">Pause</button>
      <button id="btn-next" class="secondary">Next Tick &rarr;</button>
      <span id="tick-counter" style="font-size: 0.9rem; color: #94a3b8;">Tick: 1 / 10</span>
    </div>
  </header>
  <div class="main-container">
    <div id="canvas-container">
      <canvas id="floor-canvas"></canvas>
    </div>
    <div id="sidebar">
      <div class="panel">
        <h2>Live Swarm Telemetry</h2>
        <div class="metric-row"><span>Tick Latency:</span><span class="metric-val" id="val-latency">-- ms</span></div>
        <div class="metric-row"><span>Swarm Fitness:</span><span class="metric-val" id="val-fitness">--</span></div>
        <div class="metric-row"><span>Warm-Start Seed:</span><span class="metric-val" id="val-warm">--</span></div>
        <div class="metric-row"><span>Hot-Food Wait:</span><span class="metric-val" id="val-hot">-- s</span></div>
        <div class="metric-row"><span>Walk Distance:</span><span class="metric-val" id="val-walk">-- s</span></div>
        <div class="metric-row"><span>Active Tasks:</span><span class="metric-val" id="val-tasks">--</span></div>
      </div>
      <div class="panel">
        <h2>Live Waiter Assignments</h2>
        <div id="assignment-list" style="font-size: 0.82rem; line-height: 1.5; color: #cbd5e1;"></div>
      </div>
      <div class="panel">
        <h2>Map Elements</h2>
        <div class="pulse-legend">
          <div class="legend-item"><span class="dot hot"></span> Hot Food</div>
          <div class="legend-item"><span class="dot bill"></span> Bill Request</div>
          <div class="legend-item"><span class="dot drink"></span> Drink Refill</div>
          <div class="legend-item"><span class="dot waiter"></span> Waiter Position</div>
        </div>
      </div>
    </div>
  </div>

  <script>
    const simData = {json.dumps(simulation_data)};
    const floorplan = {json.dumps(fp_dict)};

    const canvas = document.getElementById("floor-canvas");
    const ctx = canvas.getContext("2d");
    let currentTickIdx = 0;
    let isPlaying = true;
    let animProgress = 0.0;
    let lastTime = performance.now();

    function resize() {{
      canvas.width = canvas.parentElement.clientWidth;
      canvas.height = canvas.parentElement.clientHeight;
    }}
    window.addEventListener("resize", resize);
    resize();

    // Floorplan node bounds
    let minX = 0, maxX = 25, minY = 0, maxY = 15;
    floorplan.nodes.forEach(n => {{
      if (n.x > maxX) maxX = n.x + 2;
      if (n.y > maxY) maxY = n.y + 2;
    }});

    function toScreen(x, y) {{
      const padding = 60;
      const scaleX = (canvas.width - padding * 2) / (maxX - minX);
      const scaleY = (canvas.height - padding * 2) / (maxY - minY);
      const scale = Math.min(scaleX, scaleY);
      return {{
        x: padding + (x - minX) * scale + (canvas.width - padding * 2 - (maxX - minX) * scale) / 2,
        y: canvas.height - (padding + (y - minY) * scale + (canvas.height - padding * 2 - (maxY - minY) * scale) / 2)
      }};
    }}

    function getNodePos(id) {{
      const node = floorplan.nodes.find(n => n.id === id);
      return node ? toScreen(node.x, node.y) : {{ x: 100, y: 100 }};
    }}

    function updateHUD() {{
      const tick = simData.ticks[currentTickIdx];
      document.getElementById("tick-counter").innerText = `Tick: ${{currentTickIdx + 1}} / ${{simData.total_ticks}}`;
      document.getElementById("val-latency").innerText = `${{tick.elapsed_ms}} ms`;
      document.getElementById("val-fitness").innerText = tick.fitness.toFixed(1);
      document.getElementById("val-warm").innerText = tick.warm_start ? "Active (Warm)" : "Initial (Cold)";
      document.getElementById("val-hot").innerText = `${{tick.metrics.hot_wait_s}} s`;
      document.getElementById("val-walk").innerText = `${{tick.metrics.walk_s}} s`;
      document.getElementById("val-tasks").innerText = tick.active_tasks_count;

      const list = document.getElementById("assignment-list");
      list.innerHTML = "";
      Object.entries(tick.assignments).forEach(([wid, tasks]) => {{
        const row = document.createElement("div");
        row.style.marginBottom = "4px";
        const taskStr = tasks.map(t => `<b style="color:#38bdf8">${{t.table_id}}</b> (${{t.type}})`).join(" &rarr; ");
        row.innerHTML = `<span style="color:#10b981;font-weight:bold">${{wid}}:</span> ${{taskStr || "<i>idle</i>"}}`;
        list.appendChild(row);
      }});
    }}

    function render(now) {{
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      if (isPlaying) {{
        animProgress += dt * 0.4;
        if (animProgress >= 1.0) {{
          animProgress = 0.0;
          currentTickIdx = (currentTickIdx + 1) % simData.ticks.length;
          updateHUD();
        }}
      }}

      ctx.clearRect(0, 0, canvas.width, canvas.height);

      // 1. Draw floor grid paths
      ctx.strokeStyle = "rgba(51, 65, 85, 0.4)";
      ctx.lineWidth = 1;
      floorplan.nodes.forEach(n1 => {{
        floorplan.nodes.forEach(n2 => {{
          if (n1.id !== n2.id && (Math.abs(n1.x - n2.x) < 5 || Math.abs(n1.y - n2.y) < 5)) {{
            const p1 = toScreen(n1.x, n1.y);
            const p2 = toScreen(n2.x, n2.y);
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.stroke();
          }}
        }});
      }});

      // 2. Draw Nodes (Tables, Kitchen Pass, Bar)
      floorplan.nodes.forEach(n => {{
        const p = toScreen(n.x, n.y);
        const isKitchen = n.id === "kitchen_pass";
        const isBar = n.id === "bar";

        ctx.fillStyle = isKitchen ? "#dc2626" : (isBar ? "#d97706" : "#1e293b");
        ctx.strokeStyle = "#475569";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, isKitchen || isBar ? 18 : 14, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.font = "10px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(n.id, p.x, p.y + 4);
      }});

      // 3. Draw active glowing task rings
      const tick = simData.ticks[currentTickIdx];
      const pulse = Math.sin(now * 0.006) * 4;
      Object.values(tick.assignments).forEach(tasks => {{
        tasks.forEach(t => {{
          const p = getNodePos(t.table_id);
          ctx.beginPath();
          ctx.arc(p.x, p.y, 16 + pulse, 0, Math.PI * 2);
          ctx.strokeStyle = t.type === "deliver_food" ? "rgba(239, 68, 68, 0.8)" :
                           (t.type === "bill" ? "rgba(245, 158, 11, 0.8)" : "rgba(6, 182, 212, 0.8)");
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }});
      }});

      // 4. Draw moving Waiters along planned dispatch stops
      Object.entries(tick.assignments).forEach(([wid, tasks], idx) => {{
        let startNode = "kitchen_pass";
        let targetNode = tasks.length > 0 ? tasks[0].table_id : "entrance";

        const pStart = getNodePos(startNode);
        const pTarget = getNodePos(targetNode);

        // Interpolate position based on animProgress
        const curX = pStart.x + (pTarget.x - pStart.x) * animProgress;
        const curY = pStart.y + (pTarget.y - pStart.y) * animProgress;

        // Path trail
        ctx.strokeStyle = "rgba(16, 185, 129, 0.3)";
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(pStart.x, pStart.y);
        ctx.lineTo(pTarget.x, pTarget.y);
        ctx.stroke();
        ctx.setLineDash([]);

        // Waiter Dot
        ctx.fillStyle = "#10b981";
        ctx.beginPath();
        ctx.arc(curX, curY, 8, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 9px sans-serif";
        ctx.fillText(wid, curX, curY - 10);
      }});

      requestAnimationFrame(render);
    }}

    document.getElementById("btn-play-pause").addEventListener("click", () => {{
      isPlaying = !isPlaying;
      document.getElementById("btn-play-pause").innerText = isPlaying ? "Pause" : "Play";
    }});

    document.getElementById("btn-next").addEventListener("click", () => {{
      currentTickIdx = (currentTickIdx + 1) % simData.ticks.length;
      animProgress = 0.0;
      updateHUD();
    }});

    updateHUD();
    requestAnimationFrame(render);
  </script>
</body>
</html>
"""
    p = Path(output_html_path)
    p.parent.mkdir(parents=True, exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        f.write(html_content)
    return str(p.resolve())
