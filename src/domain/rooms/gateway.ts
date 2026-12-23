import type {
  Announcement,
  CardSlot,
  CardStatus,
  DelayedDeath,
  GameLogEntry,
  NightAction,
  ResourceId,
  StepPanel,
} from '../dual/game';
import type { HandIndex } from '../dual/hands';
import type { NightStepId } from '../dual/night-steps';
import type { Outcome, SettlementWindow, Winner } from '../dual/settlement';
import type {
  BoardConfiguration,
  GameMode,
  HostConfigurationSetup,
  RoleLibraryGroup,
} from './board';
import type { RoomErrorCode } from './errors';
import type { RoomPhase } from './room';

export interface RoomPlayer {
  id: string;
  nickname: string;
  seatNumber: number;
}

export interface HostRoomPlayer extends RoomPlayer {
  isDemo: boolean;
  hasViewedIdentity: boolean;
  /** Always false in single identity games. */
  hasConfirmedHand: boolean;
}

export interface ConfigurationRoleSummary {
  roleId: string;
  name: string;
  group: RoleLibraryGroup;
  symbol: string;
  summary: string;
  description: string;
  count: number;
}

export interface HostRoomView {
  code: string;
  phase: RoomPhase;
  version: number;
  demoPlayersEnabled: boolean;
  configuration: {
    mode: GameMode;
    /** Players who join by code. The host is not counted. */
    playerCount: number;
    playerSeats: readonly number[];
    roles: readonly ConfigurationRoleSummary[];
  };
  players: readonly HostRoomPlayer[];
}

export interface PlayerSeat {
  seatNumber: number;
  nickname: string;
  isOut: boolean;
}

/** The same for every player, except for their own `turn`. */
export interface PlayerGameView {
  round: number;
  stage: 'night' | 'settling' | 'day' | 'over';
  step: { number: number; total: number; actorName: string } | null;
  seats: readonly PlayerSeat[];
  announcement: Announcement | null;
  outcome: Outcome | null;
  turn: 'none' | 'open' | 'done';
}

export interface PlayerRoomView {
  code: string;
  phase: RoomPhase;
  /**
   * Counts only changes this player can see. A number shared by the room would
   * tell everyone whenever somebody else has just acted.
   */
  revision: number;
  game: PlayerGameView | null;
  mode: GameMode;
  playerCount: number;
  playerSeats: readonly number[];
  joinedCount: number;
  confirmedCount: number;
  hasConfirmedHand: boolean;
  occupiedSeats: readonly number[];
  player: RoomPlayer;
}

export interface PrivateIdentity {
  mode: 'single';
  name: string;
  factionLabel: string;
  skillSummary: string;
  publicNotes: readonly string[];
}

export interface PrivateCard {
  name: string;
  factionLabel: string;
  summary: string;
  description: string;
}

export interface PrivateHand {
  mode: 'dual';
  cards: readonly [PrivateCard, PrivateCard];
  upperIndex: HandIndex;
  isConfirmed: boolean;
  /** In the order of `cards`. Null until the first night. */
  statuses: readonly [CardStatus, CardStatus] | null;
  belongsToWerewolves: boolean;
  /** Stays `none` until the order is confirmed. */
  goldBabyNotice: 'none' | 'pending' | 'acknowledged';
}

export interface HostIdentityEntry {
  playerId: string;
  nickname: string;
  seatNumber: number;
  roleName: string;
  group: RoleLibraryGroup;
  factionLabel: string;
}

export interface HostCardEntry {
  name: string;
  group: RoleLibraryGroup;
}

export interface HostHandEntry {
  playerId: string;
  nickname: string;
  seatNumber: number;
  upper: HostCardEntry;
  lower: HostCardEntry;
  isConfirmed: boolean;
  isGoldBaby: boolean;
}

export type HostIdentities =
  | { mode: 'single'; entries: readonly HostIdentityEntry[] }
  | {
      mode: 'dual';
      hostSeat: number;
      hostCard: HostCardEntry;
      entries: readonly HostHandEntry[];
    };

export type InspectionResult = { seat: number } & (
  | { kind: 'camp'; camp: Winner }
  | { kind: 'role'; roleName: string }
  | { kind: 'unknown-role' }
);

/** What one player may know and choose while their card is called. */
export interface PlayerTurn {
  stepId: NightStepId;
  actorName: string;
  cardName: string;
  panel: StepPanel;
  action: NightAction | null;
  /** The other wolves that are awake, with their current choice. */
  teammates: readonly WolfChoice[];
  ownChoice: WolfChoice | null;
  inspection: InspectionResult | null;
}

export interface WolfChoice {
  seat: number;
  hasChosen: boolean;
  target: number | null;
}

export interface HostGameCard {
  key: string;
  seat: number;
  slot: CardSlot;
  roleId: string;
  name: string;
  group: RoleLibraryGroup;
  status: CardStatus;
  resources: Readonly<Partial<Record<ResourceId, number>>>;
  learnedRoleName: string | null;
}

export interface HostGameStep {
  id: NightStepId;
  actorName: string;
  line: string;
  actors: readonly { key: string; seat: number }[];
  /** Why nobody can act: the host still reads the step in full. */
  absence: 'dormant' | 'dead' | null;
  panel: StepPanel;
  action: NightAction | null;
  by: 'player' | 'host' | null;
  wolfChoices: readonly WolfChoice[];
  inspection: InspectionResult | null;
}

/** Everything about the running game. For the host only. */
export interface HostGameView {
  round: number;
  stage: 'night' | 'settling' | 'day' | 'over';
  steps: readonly HostGameStep[];
  stepIndex: number;
  cards: readonly HostGameCard[];
  goldBabySeats: readonly number[];
  roleChoices: readonly { id: string; name: string }[];
  settlement: SettlementWindow | null;
  announcement: Announcement | null;
  cursedSeat: number | null;
  delayedDeaths: readonly DelayedDeath[];
  pendingShotKeys: readonly string[];
  /** Whether each side's condition holds on the table right now. */
  victory: { good: boolean; wolf: boolean };
  decisiveWinner: Winner | 'draw' | null;
  outcome: Outcome | null;
  canUndo: boolean;
  log: readonly GameLogEntry[];
}

export interface JoinRoomInput {
  roomCode: string;
  nickname: string;
}

export type HostCommand =
  | { type: 'relocatePlayer'; playerId: string; seatNumber: number }
  | { type: 'removePlayer'; playerId: string }
  | { type: 'fillDemoPlayers' }
  | { type: 'lockRoster' }
  | { type: 'unlockRoster' }
  | { type: 'dealRoles' }
  | { type: 'closeRoom' }
  | { type: 'startGame' }
  /** Decides or corrects a whole step as the administrator. */
  | { type: 'setNightAction'; stepId: NightStepId; action: NightAction }
  /** Acts with the host's own card, like any other player. */
  | { type: 'submitOwnAction'; stepId: NightStepId; action: NightAction }
  | { type: 'advanceNight'; stepId: NightStepId; passIfMissing: boolean }
  | { type: 'previousNightStep' }
  | { type: 'settleNight' }
  | { type: 'continueAfterCandidate' }
  | { type: 'announceSettlement' }
  | { type: 'endDay' }
  | {
      type: 'correctCard';
      cardKey: string;
      roleId: string;
      status: CardStatus;
    }
  | { type: 'undoGame' }
  | { type: 'endGame'; outcome: Outcome };

export type PlayerCommand =
  | { type: 'takeSeat'; seatNumber: number }
  | { type: 'leaveRoom' }
  | { type: 'confirmHand'; upperIndex: HandIndex }
  | { type: 'reopenHand' }
  | { type: 'acknowledgeGoldBaby' }
  | { type: 'submitNightAction'; stepId: NightStepId; action: NightAction };

export interface IdempotentOptions {
  /** Defaults to a fresh key per call; retries of one call reuse its key. */
  idempotencyKey?: string;
}

export interface HostCommandOptions extends IdempotentOptions {
  /** The version the host was looking at when they decided. */
  expectedVersion: number;
}

export type RoomUpdate<View> =
  | { type: 'view'; view: View }
  | { type: 'connection'; status: 'online' | 'offline' }
  | { type: 'ended'; reason: RoomErrorCode };

export type RoomListener<View> = (update: RoomUpdate<View>) => void;

/**
 * One gateway instance represents one device. It keeps that device's host and
 * player credentials to itself: pages never see them, and they never belong in
 * URLs, router state or logs. Failures reject with a `RoomError`.
 */
export interface RoomGateway {
  getHostConfiguration(): Promise<HostConfigurationSetup>;

  createRoom(
    board: BoardConfiguration,
    options?: IdempotentOptions,
  ): Promise<HostRoomView>;
  /** Resolves to null when this device does not host an open room. */
  resumeHostRoom(): Promise<HostRoomView | null>;
  watchHostRoom(listener: RoomListener<HostRoomView>): () => void;
  runHostCommand(
    command: HostCommand,
    options: HostCommandOptions,
  ): Promise<HostRoomView>;
  getAllIdentities(): Promise<HostIdentities>;
  getHostGame(): Promise<HostGameView>;

  joinRoom(
    input: JoinRoomInput,
    options?: IdempotentOptions,
  ): Promise<PlayerRoomView>;
  /** Resolves to null when this device has no seat in an open room. */
  resumePlayerRoom(): Promise<PlayerRoomView | null>;
  watchPlayerRoom(listener: RoomListener<PlayerRoomView>): () => void;
  runPlayerCommand(
    command: PlayerCommand,
    options?: IdempotentOptions,
  ): Promise<PlayerRoomView | null>;
  getMyIdentity(): Promise<PrivateIdentity | PrivateHand>;
  /** Resolves to null when it is not this player's turn. */
  getMyTurn(): Promise<PlayerTurn | null>;
}
