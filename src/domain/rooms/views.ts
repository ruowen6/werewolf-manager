import type { HostConfigurationSetup, RoleCatalogEntry } from './board';
import { RoomError } from './errors';
import type {
  HostIdentityEntry,
  HostRoomView,
  PlayerRoomView,
  PrivateIdentity,
} from './gateway';
import { getPlayer, type RoomState } from './room';

const FACTION_LABELS = {
  villager: '好人阵营 · 村民',
  god: '好人阵营 · 神职',
  werewolf: '狼人阵营',
} as const;

/**
 * The host view is polled while the phone lies on the table, so it says whether
 * roles were dealt but never which ones. Those are fetched on request.
 */
export function toHostRoomView(
  room: RoomState,
  setup: HostConfigurationSetup,
  options: { demoPlayersEnabled: boolean },
): HostRoomView {
  return {
    code: room.code,
    phase: room.phase,
    version: room.version,
    demoPlayersEnabled: options.demoPlayersEnabled,
    configuration: {
      mode: 'single',
      playerCount: room.board.playerCount,
      roles: setup.roles.flatMap((role) => {
        const count = room.board.roleCounts[role.id] ?? 0;
        return count > 0
          ? [
              {
                roleId: role.id,
                name: role.name,
                group: role.group,
                symbol: role.symbol,
                summary: role.summary,
                description: role.description,
                count,
              },
            ]
          : [];
      }),
    },
    players: [...room.players]
      .sort((first, second) => first.seatNumber - second.seatNumber)
      .map((player) => ({
        id: player.id,
        nickname: player.nickname,
        seatNumber: player.seatNumber,
        isDemo: player.isDemo,
        hasViewedIdentity: player.hasViewedIdentity,
      })),
  };
}

/**
 * Built field by field on purpose: a player learns which seats are taken, not
 * who sits there, and nothing about roles, not even their own.
 */
export function toPlayerRoomView(
  room: RoomState,
  playerId: string,
): PlayerRoomView {
  const player = getPlayer(room, playerId);
  return {
    code: room.code,
    phase: room.phase,
    version: room.version,
    playerCount: room.board.playerCount,
    joinedCount: room.players.length,
    occupiedSeats: room.players
      .map((other) => other.seatNumber)
      .sort((first, second) => first - second),
    player: {
      id: player.id,
      nickname: player.nickname,
      seatNumber: player.seatNumber,
    },
  };
}

function getAssignedRole(
  room: RoomState,
  playerId: string,
  setup: HostConfigurationSetup,
): RoleCatalogEntry {
  const roleId = room.assignments?.[playerId];
  const role = setup.roles.find((candidate) => candidate.id === roleId);
  if (!role) throw new RoomError('IDENTITY_NOT_READY');
  return role;
}

export function toPrivateIdentity(
  room: RoomState,
  playerId: string,
  setup: HostConfigurationSetup,
): PrivateIdentity {
  const role = getAssignedRole(room, playerId, setup);
  return {
    name: role.name,
    factionLabel: FACTION_LABELS[role.group],
    skillSummary: role.summary,
    publicNotes: ['正式规则仍在定稿，技能细节以上帝现场说明为准。'],
  };
}

export function toHostIdentityList(
  room: RoomState,
  setup: HostConfigurationSetup,
): HostIdentityEntry[] {
  return [...room.players]
    .sort((first, second) => first.seatNumber - second.seatNumber)
    .map((player) => {
      const role = getAssignedRole(room, player.id, setup);
      return {
        playerId: player.id,
        nickname: player.nickname,
        seatNumber: player.seatNumber,
        roleName: role.name,
        group: role.group,
        factionLabel: FACTION_LABELS[role.group],
      };
    });
}
