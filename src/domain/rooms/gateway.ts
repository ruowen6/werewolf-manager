import type { PublicStage } from '../dual/day';
import type { Candidacy } from '../dual/election';
import type { Ballot } from '../dual/seat-choices';
import type {
  CardSlot,
  CardStatus,
  DayStep,
  DayVote,
  DelayedDeath,
  DualGame,
  Election,
  ElectionStep,
  GameLogEntry,
  NightAction,
  PointedAttack,
  PublicNews,
  ResourceId,
  SeatOption,
  StepPanel,
  WolfProposal,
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

export interface PlayerVoteView {
  /** Names this one vote, so that a late ballot cannot count in the next. */
  id: number;
  purpose: 'exile' | 'sheriff';
  stage: 'first' | 'pk';
  candidates: readonly number[];
  /** How many have voted, not who or for whom. */
  votedCount: number;
  voterCount: number;
  canVote: boolean;
  hasVoted: boolean;
  ownTarget: number | null;
}

/** Standing for sheriff is public once the sign-up has closed. */
export interface PlayerElectionView {
  step: ElectionStep;
  stage: 'first' | 'pk';
  /** Empty during the sign-up: until then only the number of answers shows. */
  candidates: readonly number[];
  withdrawnSeats: readonly number[];
  /** Who blew up in this election and has no part in it any more. */
  blastedSeats: readonly number[];
  answeredCount: number;
  answerCount: number;
  canSignUp: boolean;
  ownAnswer: boolean | null;
  canWithdraw: boolean;
  /** False once the sign-up has closed and nobody is left who may vote. */
  canAnybodyVote: boolean;
}

/**
 * The same for every player, except for their own `turn`, answer and ballot,
 * and for whether they may blow up.
 */
export interface PlayerGameView {
  round: number;
  stage: PublicStage;
  step: { number: number; total: number; actorName: string } | null;
  seats: readonly PlayerSeat[];
  /** Since the last dawn. */
  news: readonly PublicNews[];
  vote: PlayerVoteView | null;
  election: PlayerElectionView | null;
  sheriffSeat: number | null;
  outcome: Outcome | null;
  turn: 'none' | 'open' | 'done';
  /** Only for a player who may blow up now, with whom they may point at. */
  selfDestruct: { seats: readonly SeatOption[] } | null;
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
export type PlayerTurn =
  | NightTurn
  | { kind: 'shot'; cardName: string; seats: readonly SeatOption[] }
  | { kind: 'badge'; cardName: string; seats: readonly SeatOption[] }
  | { kind: 'prince'; cardName: string; isDeclined: boolean }
  | { kind: 'idiot'; cardName: string };

export interface NightTurn {
  kind: 'night';
  stepId: NightStepId;
  actorName: string;
  cardName: string;
  panel: StepPanel;
  action: NightAction | null;
  /** Seats of the other wolves that are awake. */
  teammates: readonly number[];
  wolfProposal: WolfProposal | null;
  /** For whoever chooses the attack tonight, and for nobody else. */
  pointedAttack: PointedAttack | null;
  inspection: InspectionResult | null;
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
  /** Waits for the host to check it with the wolves. */
  wolfProposal: WolfProposal | null;
  inspection: InspectionResult | null;
}

/** Everything about the running game. For the host only. */
export interface HostGameView {
  /** The room's version that this shows. Commands are checked against it. */
  version: number;
  round: number;
  stage: DualGame['stage'];
  dayStep: DayStep;
  steps: readonly HostGameStep[];
  stepIndex: number;
  cards: readonly HostGameCard[];
  goldBabySeats: readonly number[];
  roleChoices: readonly { id: string; name: string }[];
  settlement: SettlementWindow | null;
  /** Nights that are recorded but not announced, the oldest first. */
  heldNightRounds: readonly number[];
  /** Whether this game has a sheriff at all. */
  hasSheriffRule: boolean;
  /** Whether the election follows when this night ends. */
  isElectionNext: boolean;
  election:
    | (Election & {
        seats: readonly number[];
        candidates: readonly number[];
        voters: readonly number[];
      })
    | null;
  /** `isDying`: the badge has to be settled before the deaths are. */
  sheriff: { key: string; seat: number; isDying: boolean } | null;
  /** The sheriff has to pass the badge on or tear it up. */
  badge: { key: string; seats: readonly SeatOption[] } | null;
  /** Names the latest vote, for the sheriff or for an exile. */
  voteId: number;
  /** Who may blow up right now, and whom they may point at. */
  selfDestructs: readonly { seat: number; seats: readonly SeatOption[] }[];
  pointedAttack: PointedAttack | null;
  shooter: { key: string; seats: readonly SeatOption[] } | null;
  vote:
    | (DayVote & {
        voters: readonly number[];
        candidates: readonly number[];
      })
    | null;
  /** The sequence prince who may still annul the count. */
  prince: { key: string; offer: 'open' | 'declined' } | null;
  /** The exiled idiot who has to decide. */
  idiotKey: string | null;
  armedBomb: DualGame['armedBomb'];
  news: readonly PublicNews[];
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
  | { type: 'confirmWolfProposal' }
  | { type: 'advanceNight'; stepId: NightStepId; passIfMissing: boolean }
  | { type: 'previousNightStep' }
  | { type: 'settleNight' }
  | { type: 'continueAfterCandidate' }
  | { type: 'closeSettlement' }
  | { type: 'continueDay'; step: DayStep; passIfMissing: boolean }
  | { type: 'continueElection'; step: ElectionStep; passIfMissing: boolean }
  /** The following decide for somebody, or with the host's own card. */
  | { type: 'setShot'; targetSeat: number | null }
  | { type: 'setPrince'; isUsed: boolean }
  | { type: 'setIdiot'; isRevealed: boolean }
  /**
   * Votes for a player; the host has no vote. `expected` is what the page
   * showed for this seat: null when it had not voted yet.
   */
  | {
      type: 'setBallot';
      voteId: number;
      seat: number;
      targetSeat: number | null;
      expected: Ballot | null;
    }
  | {
      type: 'setCandidacy';
      step: ElectionStep;
      seat: number;
      candidacy: Candidacy;
      expected: Candidacy | null;
    }
  | { type: 'setBadge'; targetSeat: number | null }
  | { type: 'setSelfDestruct'; seat: number; pointedSeat: number | null }
  | { type: 'correctSheriff'; seat: number | null }
  | {
      type: 'correctCard';
      cardKey: string;
      roleId: string;
      status: CardStatus;
      allowsSkill: boolean;
    }
  | { type: 'undoGame' }
  | { type: 'endGame'; outcome: Outcome };

export type PlayerCommand =
  | { type: 'takeSeat'; seatNumber: number }
  | { type: 'leaveRoom' }
  | { type: 'confirmHand'; upperIndex: HandIndex }
  | { type: 'reopenHand' }
  | { type: 'acknowledgeGoldBaby' }
  | { type: 'submitNightAction'; stepId: NightStepId; action: NightAction }
  | { type: 'submitShot'; targetSeat: number | null }
  | { type: 'submitPrince'; isUsed: boolean }
  | { type: 'submitIdiot'; isRevealed: boolean }
  | { type: 'castBallot'; voteId: number; targetSeat: number | null }
  | { type: 'answerSignUp'; isStanding: boolean }
  | { type: 'withdrawFromElection' }
  | { type: 'submitBadge'; targetSeat: number | null }
  | { type: 'selfDestruct'; pointedSeat: number | null };

export interface IdempotentOptions {
  /** Defaults to a fresh key per call; retries of one call reuse its key. */
  idempotencyKey?: string;
}

export interface HostCommandOptions extends IdempotentOptions {
  /**
   * The version the host was looking at when they decided. Choices for a single
   * seat are checked by what they expect themselves instead, because players
   * choose at the same time.
   */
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
