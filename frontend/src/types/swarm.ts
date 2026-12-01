export type RoleView = 'customer' | 'waiter' | 'kds' | 'owner';

export type StationType = 'grill' | 'fryer' | 'oven' | 'burners' | 'bar';

export type TableStatus =
  | 'free'
  | 'ordering'
  | 'waiting_food'
  | 'dining'
  | 'bill_requested'
  | 'clearing';

export type OrderItemStatus = 'queued' | 'cooking' | 'plated' | 'delivered' | 'delayed';

export type TaskKind = 'hot_delivery' | 'drink_delivery' | 'bill_collection' | 'table_check' | 'reposition';

export interface MenuItem {
  id: string;
  name: string;
  category: 'Starters' | 'Grill & Mains' | 'Wood Oven' | 'Sides' | 'Drinks' | 'Desserts';
  description: string;
  price: number;
  prepMinutes: number;
  station: StationType;
  calories: number;
  dietary?: string;
  dwellImpactMinutes: number;
}

export interface OrderItem {
  id: string;
  ticketId: string;
  tableId: number;
  menuItemId: string;
  name: string;
  station: StationType;
  quantity: number;
  notes: string;
  prepMinutes: number;
  status: OrderItemStatus;
  createdAt: number;
  startedAt?: number;
  platedAt?: number;
  deliveredAt?: number;
  delayMinutes: number;
  scheduledStartOffsetMin: number;
  batchedWithTicketIds: string[];
  unitPrice: number;
}

export interface OrderTicket {
  id: string;
  tableId: number;
  items: OrderItem[];
  createdAt: number;
  paid: boolean;
  billRequested: boolean;
  billRequestedAt?: number;
}

export interface FloorNode {
  id: string;
  kind: 'table' | 'kitchen' | 'bar' | 'entrance';
  label: string;
  x: number; // 0..1000 coordinate space (represents ~20m x 12m floor)
  y: number; // 0..600 coordinate space
  tableId?: number;
  seats?: number;
  status?: TableStatus;
  partySize?: number;
  seatedAt?: number;
  predictedFreeAt?: number;
  pheromoneScore?: number;
}

export interface FloorObstacle {
  id: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  reason: string;
}

export interface Waiter {
  id: string;
  name: string;
  code: string;
  currentNodeId: string;
  x: number;
  y: number;
  capacity: number;
  totalWalkMeters: number;
  completedCount: number;
}

export interface SwarmTask {
  id: string;
  kind: TaskKind;
  tableId: number;
  targetNodeId: string;
  pickupNodeId: string;
  title: string;
  urgency: 'hot' | 'bill' | 'normal';
  createdAt: number;
  readyAt: number;
  assignedWaiterId: string | null;
  sequenceIndex: number;
  estimatedWalkSeconds: number;
  delayedCount: number;
  orderItemId?: string;
}

export interface WaiterRoute {
  waiterId: string;
  taskIds: string[];
  nodeSequence: string[];
  totalSeconds: number;
  walkMeters: number;
}

export interface StationSlot {
  station: StationType;
  capacity: number;
  activeCount: number;
  queuedCount: number;
  nextFreeMinutes: number;
}

export interface SeatingRecommendation {
  tableId: number;
  tableLabel: string;
  seats: number;
  acoScore: number;
  pheromone: number;
  predictedDwellMin: number;
  reason: string;
}

export interface SwarmMetrics {
  tickNumber: number;
  lastTickAt: number;
  nextTickAt: number;
  psoSolveMs: number;
  psoIterationsUsed: number;
  psoMaxIterations: number;
  inertiaOmega: number;
  fitnessScore: number;
  hotFoodWaitAvgMin: number;
  hotFoodWaitBaselineMin: number;
  ticketCompletionAvgMin: number;
  ticketCompletionBaselineMin: number;
  waiterWalkAvgMeters: number;
  waiterWalkBaselineMeters: number;
  coversPerHour: number;
  hysteresisRetainedPct: number;
  earlyStopped: boolean;
  particleConvergenceHistory: number[];
  agentInsights: string[];
  reportSummary: string;
}

export interface RestaurantBlackboard {
  tables: FloorNode[];
  stations: FloorNode[];
  obstacles: FloorObstacle[];
  waiters: Waiter[];
  tickets: OrderTicket[];
  tasks: SwarmTask[];
  routes: WaiterRoute[];
  stationSlots: StationSlot[];
  metrics: SwarmMetrics;
  recentEvents: {
    id: string;
    timestamp: number;
    actor: string;
    message: string;
  }[];
}
