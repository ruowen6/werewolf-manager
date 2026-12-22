import type { HandIndex } from '../dual/hands';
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

export interface PlayerRoomView {
  code: string;
  phase: RoomPhase;
  version: number;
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
  | { type: 'closeRoom' };

export type PlayerCommand =
  | { type: 'takeSeat'; seatNumber: number }
  | { type: 'leaveRoom' }
  | { type: 'confirmHand'; upperIndex: HandIndex }
  | { type: 'reopenHand' }
  | { type: 'acknowledgeGoldBaby' };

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
}
