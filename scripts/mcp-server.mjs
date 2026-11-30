#!/usr/bin/env node
// Local MCP (Model Context Protocol) stdio server for the live Room Planner desktop app.
// Zero dependencies: speaks JSON-RPC 2.0 over stdin/stdout and forwards calls to Room Planner's loopback bridge.
import { createInterface } from 'node:readline';

const BRIDGE_URL = process.env.ROOM_PLANNER_BRIDGE ?? 'http://127.0.0.1:47821/rpc';

const TOOLS = [
  {
    name: 'get_plan',
    description: 'Read the currently open floor plan in Room Planner: rooms (corners in cm, openings, interior walls), layouts, placed furniture, and clearance issues.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_furniture',
    description: 'List all available furniture presets and custom "My stuff" definitions (id, name, category, size WxDxH in cm).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'add_room',
    description: 'Create a new room polygon (corners in cm, at least 3 points) and make it the active room. Returns { ok, roomId }.',
    inputSchema: {
      type: 'object',
      required: ['points'],
      properties: {
        name: { type: 'string', description: 'Room name (auto-uniquified if duplicate)' },
        points: {
          type: 'array',
          minItems: 3,
          description: 'Ordered polygon corners in plan cm (no repeated last point)',
          items: {
            type: 'object',
            required: ['x', 'y'],
            properties: { x: { type: 'number' }, y: { type: 'number' } },
          },
        },
        ceilingHeight: { type: 'number', description: 'Ceiling height in cm (default 243.84)' },
        wallThickness: { type: 'number', description: 'Wall thickness in cm (default 12)' },
        wallColor: { type: 'string', description: 'Wall color as #rrggbb hex string' },
        floor: { type: 'string', enum: ['wood', 'carpet', 'tile'], description: 'Floor material' },
      },
    },
  },
  {
    name: 'update_room',
    description: 'Update an existing room by roomId (rename, reshape polygon, change ceilingHeight, wallThickness, wallColor, or floor).',
    inputSchema: {
      type: 'object',
      required: ['roomId'],
      properties: {
        roomId: { type: 'string', description: 'Room id from get_plan or add_room' },
        name: { type: 'string', description: 'New room name' },
        points: {
          type: 'array',
          minItems: 3,
          description: 'Replacement polygon corners in plan cm',
          items: {
            type: 'object',
            required: ['x', 'y'],
            properties: { x: { type: 'number' }, y: { type: 'number' } },
          },
        },
        ceilingHeight: { type: 'number', description: 'Ceiling height in cm' },
        wallThickness: { type: 'number', description: 'Wall thickness in cm' },
        wallColor: { type: 'string', description: 'Wall color as #rrggbb hex string' },
        floor: { type: 'string', enum: ['wood', 'carpet', 'tile'], description: 'Floor material' },
      },
    },
  },
  {
    name: 'delete_room',
    description: 'Delete a room by roomId.',
    inputSchema: {
      type: 'object',
      required: ['roomId'],
      properties: {
        roomId: { type: 'string', description: 'Room id to delete' },
      },
    },
  },
  {
    name: 'select_room',
    description: 'Open a room in Room Planner by roomId or exact room name so subsequent furniture commands act on it.',
    inputSchema: {
      type: 'object',
      properties: {
        roomId: { type: 'string', description: 'Room id from get_plan' },
        name: { type: 'string', description: 'Room name (case-insensitive)' },
      },
    },
  },
  {
    name: 'create_layout',
    description: 'Create a new layout (or duplicate the current one) in the active room so you can try alternate arrangements without overwriting the existing layout.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Name for the new layout' },
        duplicateCurrent: { type: 'boolean', description: 'Copy furniture from the active layout' },
      },
    },
  },
  {
    name: 'place_item',
    description: 'Place a furniture item in the active room/layout (coordinates in cm, rotation in degrees clockwise; at rotation 0 the front faces +y). Returns the item id and any fit issues.',
    inputSchema: {
      type: 'object',
      required: ['defId'],
      properties: {
        defId: { type: 'string', description: 'Furniture defId from list_furniture (e.g. preset-sofa-3seat)' },
        x: { type: 'number', description: 'Center X in plan cm (defaults to room centroid)' },
        y: { type: 'number', description: 'Center Y in plan cm (defaults to room centroid)' },
        rotation: { type: 'number', description: 'Rotation in degrees clockwise (0, 90, 180, 270...)' },
        colors: { type: 'object', description: 'Optional #rrggbb overrides for body, cushion, frame, accent' },
      },
    },
  },
  {
    name: 'move_item',
    description: 'Move, rotate, or recolour a placed furniture item by id. Returns updated fit issues.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Placed item id from get_plan or place_item' },
        x: { type: 'number', description: 'New center X in plan cm' },
        y: { type: 'number', description: 'New center Y in plan cm' },
        rotation: { type: 'number', description: 'New rotation in degrees clockwise' },
        colors: { type: 'object', description: 'Optional #rrggbb overrides for body, cushion, frame, accent' },
      },
    },
  },
  {
    name: 'delete_item',
    description: 'Remove a placed furniture item by id.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', description: 'Placed item id' } },
    },
  },
  {
    name: 'add_opening',
    description: 'Add a door, window, outlet, radiator, or open wall gap to a wall of the active room. Optional dimensions default to standard sizes for the kind.',
    inputSchema: {
      type: 'object',
      required: ['kind', 'wall', 'offset'],
      properties: {
        kind: { type: 'string', enum: ['door', 'window', 'outlet', 'radiator', 'open'] },
        wall: { type: 'integer', minimum: 0, description: 'Wall index (points[wall] to points[(wall+1)%n])' },
        offset: { type: 'number', minimum: 0, description: 'Distance along the wall from points[wall] to the opening centre (cm)' },
        width: { type: 'number', description: 'Opening width in cm' },
        height: { type: 'number', description: 'Opening height in cm (ignored for open)' },
        sill: { type: 'number', description: 'Elevation of bottom edge above floor in cm' },
        swing: {
          type: 'object',
          description: 'Door swing (doors only)',
          properties: {
            hinge: { type: 'string', enum: ['start', 'end'] },
            side: { type: 'string', enum: ['in', 'out'] },
          },
          required: ['hinge', 'side'],
        },
      },
    },
  },
  {
    name: 'update_opening',
    description: 'Update an existing opening in the active room by id.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: {
        id: { type: 'string', description: 'Opening id from get_plan or add_opening' },
        wall: { type: 'integer', minimum: 0, description: 'Wall index' },
        offset: { type: 'number', minimum: 0, description: 'Distance along wall to centre (cm)' },
        width: { type: 'number', description: 'Opening width in cm' },
        height: { type: 'number', description: 'Opening height in cm' },
        sill: { type: 'number', description: 'Sill elevation in cm' },
        swing: {
          type: 'object',
          description: 'Door swing (doors only)',
          properties: {
            hinge: { type: 'string', enum: ['start', 'end'] },
            side: { type: 'string', enum: ['in', 'out'] },
          },
          required: ['hinge', 'side'],
        },
      },
    },
  },
  {
    name: 'delete_opening',
    description: 'Remove an opening from the active room by id.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', description: 'Opening id' } },
    },
  },
  {
    name: 'add_interior_wall',
    description: 'Add a freestanding interior/stub wall segment (centreline ax,ay to bx,by in cm) to the active room.',
    inputSchema: {
      type: 'object',
      required: ['ax', 'ay', 'bx', 'by'],
      properties: {
        ax: { type: 'number' }, ay: { type: 'number' },
        bx: { type: 'number' }, by: { type: 'number' },
        thickness: { type: 'number', description: 'Optional wall thickness in cm' },
      },
    },
  },
  {
    name: 'delete_interior_wall',
    description: 'Remove a freestanding interior/stub wall from the active room by id.',
    inputSchema: {
      type: 'object',
      required: ['id'],
      properties: { id: { type: 'string', description: 'Interior wall id' } },
    },
  },
  {
    name: 'set_view',
    description: 'Switch the Room Planner UI view mode (plan, 3d, split, or compare) and optionally enter/exit room-level focus.',
    inputSchema: {
      type: 'object',
      required: ['view'],
      properties: {
        view: { type: 'string', enum: ['plan', '3d', 'split', 'compare'] },
        roomOpen: { type: 'boolean', description: 'True to enter active room view, false to return to whole-plan view' },
      },
    },
  },
  {
    name: 'check_fit',
    description: 'Run clearance and collision checks on the active room and layout.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'undo',
    description: 'Undo the last change in Room Planner.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'redo',
    description: 'Redo the last undone change in Room Planner.',
    inputSchema: { type: 'object', properties: {} },
  },
];

const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

async function callBridge(tool, args) {
  let res;
  try {
    res = await fetch(BRIDGE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool, args: args ?? {} }),
    });
  } catch {
    throw new Error('Room Planner desktop app is not open. Open Room Planner from your Desktop shortcut and try again.');
  }
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(data.error ?? `Bridge HTTP ${res.status}`);
  return data.result;
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (id === undefined) return; // JSON-RPC notification (e.g. notifications/initialized)
  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0', id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'room-planner', version: '1.0.0' },
        },
      });
    } else if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
    } else if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    } else if (method === 'tools/call') {
      const result = await callBridge(params?.name, params?.arguments);
      send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] } });
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (err) {
    if (method === 'tools/call') {
      send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }] } });
    } else {
      send({ jsonrpc: '2.0', id, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } });
    }
  }
});
