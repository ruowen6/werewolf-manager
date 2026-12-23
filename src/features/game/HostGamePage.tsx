import { useEffect, useMemo, useRef, useState } from 'react';

import { useRoomGateway } from '../../app/RoomGatewayProvider';
import { RoleGlyph } from '../../components/ProductGlyph';
import {
  HOST_SEAT,
  type CardStatus,
  type DayStep,
  type WolfProposal,
} from '../../domain/dual/game';
import type { NightStepId } from '../../domain/dual/night-steps';
import type { Outcome } from '../../domain/dual/settlement';
import type {
  HostCommand,
  HostGameCard,
  HostGameStep,
  HostGameView,
  HostRoomView,
} from '../../domain/rooms/gateway';
import { HostPrompt } from '../host/night-demo/HostPrompt';
import { ConfirmDialog } from '../rooms/ConfirmDialog';
import { getErrorMessage } from '../rooms/room-error-messages';
import { CorrectCardDialog } from './CorrectCardDialog';
import {
  formatCard,
  formatCauses,
  formatInspection,
  formatLogEntry,
  formatNews,
  formatPanel,
  formatSeats,
  formatStepState,
  OUTCOME_LABELS,
  SLOT_LABELS,
  STATUS_LABELS,
} from './game-text';
import {
  getDayLine,
  HostBadgePanel,
  HostDayPanel,
  HostShotPanel,
} from './HostDayPanel';
import {
  ELECTION_STEP_LABELS,
  getElectionLine,
  HostElectionPanel,
} from './HostElectionPanel';
import { NightActionForm } from './NightActionForm';

const STEP_TONES: Partial<Record<NightStepId, string>> = {
  'wolf-team': 'wolf',
  'hidden-wolf': 'wolf',
  'hidden-wolf-learn': 'wolf',
  'wolf-king-status': 'wolf',
  witch: 'witch',
  seer: 'seer',
  elder: 'guard',
};

const DAY_STEP_LABELS: Record<DayStep, string> = {
  dawn: '天亮公布',
  speeches: '发言',
  vote: '放逐投票',
  'vote-result': '公布票数',
  idiot: '公布票数',
  evening: '白天结束',
};

const OUTCOMES: readonly Outcome[] = ['wolf', 'good', 'draw', 'third-party'];

interface HostGamePageProps {
  room: HostRoomView;
  isBusy: boolean;
  isOnline: boolean;
  /** Checked against the version of the game that the host was looking at. */
  onCommand: (
    command: HostCommand,
    expectedVersion: number,
  ) => Promise<boolean>;
}

/** Starts over with every step, because it is mounted with the step's key. */
function StepTimer() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const intervalId = window.setInterval(
      () => setSeconds((current) => current + 1),
      1000,
    );
    return () => window.clearInterval(intervalId);
  }, []);

  return <span className="step-timer">已停留 {seconds} 秒</span>;
}

function AbsenceNote({ step }: { step: HostGameStep }) {
  if (!step.absence) return null;
  return (
    <div className="absence-note" role="note">
      <strong>
        {step.absence === 'dead'
          ? `${step.actorName}已经出局`
          : `${step.actorName}还没有生效`}
        ，没有人会行动
      </strong>
      <p>请照常念完，停留和平时差不多的时间再继续，否则其他玩家会听出来。</p>
      <StepTimer />
    </div>
  );
}

function StepData({
  step,
  names,
  pointedAttack,
}: {
  step: HostGameStep;
  names: ReadonlyMap<number, string>;
  pointedAttack: HostGameView['pointedAttack'];
}) {
  const info = formatPanel(step.panel);
  if (step.absence) return null;

  return (
    <dl className="step-data">
      <div>
        <dt>行动的人</dt>
        <dd>
          {step.actors
            .map(({ seat }) => `${seat} 号 ${names.get(seat) ?? ''}`)
            .join('、')}
        </dd>
      </div>
      {info ? (
        <div>
          <dt>告诉{step.actorName}</dt>
          <dd>{info}</dd>
        </div>
      ) : null}
      {pointedAttack &&
      step.panel.kind === 'target' &&
      step.panel.purpose === 'attack' ? (
        <div>
          <dt>自爆指刀</dt>
          <dd>
            {pointedAttack.bySeat} 号指刀 {pointedAttack.targetSeat}{' '}
            号，已显示给她们，不要念
          </dd>
        </div>
      ) : null}
      <div>
        <dt>结果</dt>
        <dd>{formatStepState(step)}</dd>
      </div>
      {step.inspection ? (
        <div>
          <dt>查验结果</dt>
          <dd>{formatInspection(step.inspection)}</dd>
        </div>
      ) : null}
    </dl>
  );
}

/** The wolves have decided. The host checks the number with them. */
function WolfConfirmation({
  step,
  proposal,
  names,
  isBusy,
  onCommand,
}: {
  step: HostGameStep;
  proposal: WolfProposal;
  names: ReadonlyMap<number, string>;
  isBusy: boolean;
  onCommand: (command: HostCommand) => void;
}) {
  const [isChanging, setIsChanging] = useState(false);
  const decision =
    proposal.target === null ? '空刀' : `刀 ${proposal.target} 号`;

  return (
    <section
      className="game-panel wolf-confirmation"
      aria-labelledby="wolf-confirmation-title"
    >
      <h2 id="wolf-confirmation-title">狼人决定{decision}，确认吗？</h2>
      <p>请和狼人核对。如果不是这个结果，你可以直接更改。</p>
      <div className="game-actions">
        <button
          className="primary-button"
          type="button"
          disabled={isBusy}
          onClick={() => onCommand({ type: 'confirmWolfProposal' })}
        >
          确认{decision}
        </button>
        <button
          className="secondary-button"
          type="button"
          aria-expanded={isChanging}
          disabled={isBusy}
          onClick={() => setIsChanging((current) => !current)}
        >
          {isChanging ? '不更改了' : '更改'}
        </button>
      </div>
      {isChanging ? (
        <div className="wolf-confirmation__editor">
          <NightActionForm
            panel={step.panel}
            names={names}
            initialAction={{ kind: 'target', seat: proposal.target }}
            isBusy={isBusy}
            onSubmit={(action) =>
              onCommand({ type: 'setNightAction', stepId: step.id, action })
            }
          />
        </div>
      ) : null}
    </section>
  );
}

function CardBoard({
  game,
  names,
  onCorrect,
}: {
  game: HostGameView;
  names: ReadonlyMap<number, string>;
  onCorrect: ((card: HostGameCard) => void) | null;
}) {
  const seats = [...new Set(game.cards.map((card) => card.seat))];

  return (
    <ol className="card-board">
      {seats.map((seat) => (
        <li key={seat}>
          <p className="card-board__seat">
            <strong>{seat} 号</strong>
            <span>{names.get(seat)}</span>
            {game.goldBabySeats.includes(seat) ? (
              <span className="gold-baby-badge">金宝宝</span>
            ) : null}
            {game.sheriff?.seat === seat ? (
              <span className="gold-baby-badge">警长</span>
            ) : null}
          </p>
          <div className="card-board__cards">
            {game.cards
              .filter((card) => card.seat === seat)
              .map((card) => {
                const notes = [
                  card.resources.antidote !== undefined
                    ? `解药 ${card.resources.antidote}`
                    : null,
                  card.resources.poison !== undefined
                    ? `毒药 ${card.resources.poison}`
                    : null,
                  card.resources.shot !== undefined
                    ? `子弹 ${card.resources.shot}`
                    : null,
                  card.learnedRoleName ? `已学习${card.learnedRoleName}` : null,
                ].filter(Boolean);
                return (
                  <button
                    key={card.key}
                    className="board-card"
                    type="button"
                    data-status={card.status}
                    data-group={card.group}
                    disabled={!onCorrect}
                    aria-label={`更正${formatCard(card)}，${STATUS_LABELS[card.status]}`}
                    onClick={() => onCorrect?.(card)}
                  >
                    <small>
                      {SLOT_LABELS[card.slot]} · {STATUS_LABELS[card.status]}
                    </small>
                    <span className="host-identity-role">
                      <RoleGlyph roleName={card.name} />
                      {card.name}
                    </span>
                    {notes.length > 0 ? (
                      <small>{notes.join(' · ')}</small>
                    ) : null}
                  </button>
                );
              })}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Answers may overtake each other; never step back to an older one. */
function keepNewest(
  current: HostGameView | null,
  next: HostGameView,
): HostGameView {
  return current && next.version < current.version ? current : next;
}

export function HostGamePage({
  room,
  isBusy: isSending,
  isOnline,
  onCommand,
}: HostGamePageProps) {
  const gateway = useRoomGateway();
  const [game, setGame] = useState<HostGameView | null>(null);
  const [isUpdating, setIsUpdating] = useState(false);
  const isBusy = isSending || isUpdating;
  const [loadError, setLoadError] = useState('');
  const [showsData, setShowsData] = useState(true);
  const [repeatKey, setRepeatKey] = useState(0);
  const [editedStepId, setEditedStepId] = useState<NightStepId | null>(null);
  const [editedCard, setEditedCard] = useState<HostGameCard | null>(null);
  const [confirmation, setConfirmation] = useState<
    { type: 'close' } | { type: 'end'; outcome: Outcome } | null
  >(null);
  const promptRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let isCurrent = true;
    gateway
      .getHostGame()
      .then((next) => {
        if (!isCurrent) return;
        setGame((current) => keepNewest(current, next));
        setLoadError('');
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoadError(getErrorMessage(error));
      });
    return () => {
      isCurrent = false;
    };
  }, [gateway, room.version]);

  const names = useMemo(
    () =>
      new Map([
        [HOST_SEAT, '上帝（你）'],
        ...room.players.map(
          (player) =>
            [
              player.seatNumber,
              player.isDemo ? `${player.nickname}（演示）` : player.nickname,
            ] as const,
        ),
      ]),
    [room.players],
  );

  if (!game) {
    return (
      <section className="game-console game-tone" aria-label="主持控制台">
        <div className="loading-panel" role="status">
          {loadError || '正在读取本局数据…'}
        </div>
      </section>
    );
  }

  const step = game.stage === 'night' ? game.steps[game.stepIndex] : undefined;
  const demoSeats = room.players
    .filter((player) => player.isDemo)
    .map((player) => player.seatNumber);
  // Nobody else will choose for the host's own card or for demo players.
  const actsForStep =
    step !== undefined &&
    step.actors.length > 0 &&
    step.actors.every(
      ({ seat }) => seat === HOST_SEAT || demoSeats.includes(seat),
    );
  const editedStep = game.steps.find(
    (candidate, index) =>
      candidate.id === editedStepId && index <= game.stepIndex,
  );
  const canCorrect = ['night', 'election', 'day'].includes(game.stage);
  const canCorrectSheriff =
    game.hasSheriffRule &&
    !game.election &&
    (game.stage === 'day' || (game.stage === 'night' && game.round > 1));
  const blast =
    game.stage === 'settling'
      ? game.news.find((item) => item.type === 'blast')
      : undefined;
  const cardOf = (key: string) => game.cards.find((card) => card.key === key);
  const roleNames = new Map(game.roleChoices.map(({ id, name }) => [id, name]));
  const dayProps = {
    game,
    names,
    demoSeats,
    showsData,
    isBusy,
    onCommand: (command: HostCommand) => void run(command),
  };

  async function run(command: HostCommand) {
    if (!game) return;
    // Nothing can be pressed before the page shows what the command has done.
    setIsUpdating(true);
    const isApplied = await onCommand(command, game.version);
    if (isApplied && command.type !== 'closeRoom') {
      await gateway
        .getHostGame()
        .then((next) => setGame((current) => keepNewest(current, next)))
        .catch(() => undefined);
    }
    setIsUpdating(false);
    if (isApplied) {
      setEditedStepId(null);
      setEditedCard(null);
    }
  }

  function renderNight() {
    if (!step) {
      return (
        <>
          <HostPrompt
            ref={promptRef}
            actorLabel="夜晚结束"
            prompt="所有环节都念完了。"
            repeatKey={repeatKey}
          />
          <div className="game-actions">
            <button
              className="primary-button"
              type="button"
              disabled={isBusy}
              onClick={() => void run({ type: 'settleNight' })}
            >
              {!game?.isElectionNext
                ? '结束夜晚，开始结算'
                : game.election
                  ? '天亮，继续警长竞选'
                  : '天亮，开始警长竞选'}
            </button>
          </div>
        </>
      );
    }

    const isDecided = step.absence !== null || step.action !== null;
    const isOwnTurn = step.actors.some(({ seat }) => seat === HOST_SEAT);
    const proposal = step.action ? null : step.wolfProposal;
    return (
      <>
        <HostPrompt
          ref={promptRef}
          actorLabel={`${step.actorName}行动`}
          prompt={
            game?.stepIndex === 0 ? `天黑请闭眼。${step.line}` : step.line
          }
          repeatKey={repeatKey}
        />
        {showsData ? (
          <>
            <AbsenceNote key={`${game?.round}:${step.id}`} step={step} />
            <StepData
              step={step}
              names={names}
              pointedAttack={game?.pointedAttack ?? null}
            />
            {(actsForStep || isOwnTurn) && !step.action && !proposal ? (
              <section className="game-panel" aria-label="你来选择">
                <h3>{isOwnTurn ? '轮到你自己的牌' : '代演示玩家选择'}</h3>
                {isOwnTurn && !actsForStep ? (
                  <p>你和狼队友谁来选都可以，选好后请和她们核对。</p>
                ) : null}
                <NightActionForm
                  key={`${game?.round}:${step.id}`}
                  panel={step.panel}
                  names={names}
                  isBusy={isBusy}
                  onSubmit={(action) =>
                    void run({
                      type: actsForStep ? 'setNightAction' : 'submitOwnAction',
                      stepId: step.id,
                      action,
                    })
                  }
                />
              </section>
            ) : null}
          </>
        ) : null}
        {proposal ? (
          <WolfConfirmation
            key={`${game?.round}:${proposal.bySeat}:${proposal.target}`}
            step={step}
            proposal={proposal}
            names={names}
            isBusy={isBusy}
            onCommand={(command) => void run(command)}
          />
        ) : (
          <div className="game-actions">
            <button
              className="primary-button"
              type="button"
              disabled={isBusy || !isDecided}
              onClick={() =>
                void run({
                  type: 'advanceNight',
                  stepId: step.id,
                  passIfMissing: false,
                })
              }
            >
              {isDecided ? '念完了，下一环节' : `等待${step.actorName}选择`}
            </button>
            {isDecided ? null : (
              <button
                className="secondary-button"
                type="button"
                disabled={isBusy}
                onClick={() =>
                  void run({
                    type: 'advanceNight',
                    stepId: step.id,
                    passIfMissing: true,
                  })
                }
              >
                记为放弃，下一环节
              </button>
            )}
          </div>
        )}
      </>
    );
  }

  function renderSettlement(current: HostGameView) {
    const { settlement } = current;
    if (!settlement) return null;
    const isNight = settlement.kind === 'night';
    const isBlast = settlement.kind === 'blast';
    const nightRound = current.heldNightRounds[0] ?? current.round;
    const isEarlierNight = isNight && nightRound < current.round;
    const title = {
      night: isEarlierNight ? `第 ${nightRound} 夜结算完成` : '夜间结算完成',
      shots: '开枪结算完成',
      bomb: '炸弹结算完成',
      rogue: '发言结束后的结算',
      exile: '放逐结算完成',
      blast: '自爆结算完成',
    }[settlement.kind];
    const deadSeats = [
      ...new Set(
        settlement.deaths.map((death) => cardOf(death.key)?.seat ?? 0),
      ),
    ].sort((first, second) => first - second);

    return (
      <section className="game-panel" aria-labelledby="settlement-title">
        <h2 id="settlement-title">
          {settlement.candidate
            ? `${OUTCOME_LABELS[settlement.candidate.winner]}的条件已经达成`
            : title}
        </h2>
        {showsData ? (
          <ul className="settlement-list">
            {settlement.deaths.map((death) => {
              const card = cardOf(death.key);
              return (
                <li key={death.key}>
                  {card ? formatCard(card) : death.key}死亡（
                  {formatCauses(death.causes)}）
                </li>
              );
            })}
            {settlement.effects
              .filter((effect) => effect.status === 'prevented')
              .map((effect) => (
                <li key={`saved-${effect.targetKeys.join()}`}>
                  {effect.targetKeys
                    .map((key) => cardOf(key))
                    .map((card) => (card ? formatCard(card) : ''))
                    .join('、')}
                  被解药救下
                </li>
              ))}
            {settlement.deaths.length === 0 ? <li>没有牌死亡</li> : null}
          </ul>
        ) : null}
        {settlement.candidate ? (
          <>
            <p>
              你可以在这里结束游戏。继续的话，后面的效果照常结算，但仍以最先达成的一方为准。
            </p>
            <div className="game-actions">
              <button
                className="primary-button"
                type="button"
                disabled={isBusy}
                onClick={() =>
                  setConfirmation({
                    type: 'end',
                    outcome:
                      current.decisiveWinner ??
                      settlement.candidate?.winner ??
                      'draw',
                  })
                }
              >
                判断游戏结束
              </button>
              <button
                className="secondary-button"
                type="button"
                disabled={isBusy}
                onClick={() => void run({ type: 'continueAfterCandidate' })}
              >
                继续结算
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              {isBlast
                ? `所有人都已经看到 ${formatSeats(deadSeats)}自爆。`
                : `玩家现在还看不到结果。公布时只会显示座位号：${
                    deadSeats.length > 0
                      ? formatSeats(deadSeats)
                      : isNight
                        ? '平安夜'
                        : '没有人死亡'
                  }。`}
              {current.sheriff?.isDying
                ? '死亡的牌里有警长，要先处理警徽。'
                : ''}
            </p>
            {isBlast && showsData ? (
              <p>
                {current.pointedAttack
                  ? `${current.pointedAttack.bySeat} 号指刀 ${current.pointedAttack.targetSeat} 号，今晚会显示给选刀的狼。不要念出来。`
                  : '没有指刀。'}
              </p>
            ) : null}
            <div className="game-actions">
              <button
                className="primary-button"
                type="button"
                disabled={isBusy}
                onClick={() => void run({ type: 'closeSettlement' })}
              >
                {current.sheriff?.isDying
                  ? '先处理警徽'
                  : isBlast
                    ? '天黑，进入下一夜'
                    : isEarlierNight
                      ? `公布第 ${nightRound} 夜的结果`
                      : isNight
                        ? '天亮，公布结果'
                        : '公布结果，继续'}
              </button>
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <section
      className={`game-console game-tone${step ? ` night-demo--${STEP_TONES[step.id] ?? 'moon'}` : ''}`}
      aria-label="主持控制台"
    >
      <header className="game-console__header">
        <div className="night-progress">
          <div className="night-progress__labels">
            <span>
              第 {game.round}{' '}
              {
                {
                  night: '夜',
                  day: '天',
                  election: '天 · 警长竞选',
                  settling: '轮 · 结算',
                  shooting: '轮 · 开枪',
                  badge: '轮 · 警徽',
                  over: '轮 · 已结束',
                }[game.stage]
              }
            </span>
            {step ? (
              <strong>
                {game.stepIndex + 1} / {game.steps.length}
              </strong>
            ) : null}
          </div>
          {game.stage === 'night' ? (
            <div className="night-progress__track" aria-hidden="true">
              <span
                style={{
                  width: `${(game.stepIndex / game.steps.length) * 100}%`,
                }}
              />
            </div>
          ) : null}
        </div>
        <button
          className="secondary-button"
          type="button"
          aria-pressed={!showsData}
          onClick={() => setShowsData((current) => !current)}
        >
          {showsData ? '隐藏身份数据' : '显示身份数据'}
        </button>
      </header>

      {isOnline && !loadError ? null : (
        <p className="connection-banner" role="status">
          {loadError || '连接中断，正在重试。数据可能不是最新的。'}
        </p>
      )}

      {game.stage === 'night' ? renderNight() : null}
      {game.stage === 'election' && game.election ? (
        <>
          <HostPrompt
            ref={promptRef}
            actorLabel={ELECTION_STEP_LABELS[game.election.step]}
            prompt={getElectionLine(game.election)}
            repeatKey={repeatKey}
          />
          <HostElectionPanel {...dayProps} />
        </>
      ) : null}
      {game.settlement?.kind === 'blast' && blast ? (
        <HostPrompt
          ref={promptRef}
          actorLabel="自爆"
          prompt={formatNews(blast, game.round)}
          repeatKey={repeatKey}
        />
      ) : null}
      {game.stage === 'settling' ? renderSettlement(game) : null}
      {game.stage === 'badge' ? (
        <>
          <div className="absence-note" role="note">
            <strong>警长要处理警徽，这时不用念</strong>
            <p>其他玩家看到的还是上一个画面。决定之后会和死讯一起公布。</p>
          </div>
          <HostBadgePanel {...dayProps} />
        </>
      ) : null}
      {game.stage === 'shooting' ? (
        <>
          <div className="absence-note" role="note">
            <strong>有人可以开枪，这时不用念</strong>
            <p>其他玩家看到的还是上一个画面。说出来大家就知道死者有枪。</p>
          </div>
          <HostShotPanel {...dayProps} />
        </>
      ) : null}
      {game.stage === 'day' ? (
        <>
          <HostPrompt
            ref={promptRef}
            actorLabel={DAY_STEP_LABELS[game.dayStep]}
            prompt={getDayLine(game)}
            repeatKey={repeatKey}
          />
          <HostDayPanel {...dayProps} />
        </>
      ) : null}
      {game.stage === 'over' && game.outcome ? (
        <HostPrompt
          ref={promptRef}
          actorLabel="游戏结束"
          prompt={`游戏结束，${OUTCOME_LABELS[game.outcome]}。`}
          repeatKey={repeatKey}
        />
      ) : null}

      <div className="game-tools">
        <button
          type="button"
          onClick={() => {
            setRepeatKey((current) => current + 1);
            promptRef.current?.focus();
          }}
        >
          重复提示
        </button>
        <button
          type="button"
          disabled={isBusy || game.stage !== 'night' || game.stepIndex === 0}
          onClick={() => void run({ type: 'previousNightStep' })}
        >
          上一步
        </button>
        <button
          type="button"
          disabled={isBusy || !game.canUndo}
          onClick={() => void run({ type: 'undoGame' })}
        >
          撤销上次操作
        </button>
      </div>

      {showsData ? (
        <>
          {game.stage === 'night' ? (
            <section className="game-panel" aria-labelledby="night-log-title">
              <h2 id="night-log-title">本夜记录</h2>
              <p className="section-description">
                更正后，受影响的环节会自动退回重选。
              </p>
              <ol className="night-record">
                {game.steps.slice(0, game.stepIndex + 1).map((entry) => (
                  <li key={entry.id}>
                    <span>
                      <strong>{entry.actorName}</strong>
                      <small>{formatStepState(entry)}</small>
                    </span>
                    {entry.actors.length > 0 ? (
                      <button
                        type="button"
                        aria-expanded={editedStepId === entry.id}
                        aria-label={`更正${entry.actorName}的选择`}
                        onClick={() =>
                          setEditedStepId((current) =>
                            current === entry.id ? null : entry.id,
                          )
                        }
                      >
                        {entry.action ? '更正' : '代选'}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ol>
              {editedStep ? (
                <div className="night-record__editor">
                  <h3>{editedStep.actorName}</h3>
                  <NightActionForm
                    key={editedStep.id}
                    panel={editedStep.panel}
                    names={names}
                    initialAction={editedStep.action}
                    isBusy={isBusy}
                    onSubmit={(action) =>
                      void run({
                        type: 'setNightAction',
                        stepId: editedStep.id,
                        action,
                      })
                    }
                  />
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="game-panel" aria-labelledby="card-board-title">
            <h2 id="card-board-title">场上身份</h2>
            <p className="section-description">
              {canCorrect
                ? '点一张牌可以更正身份，或判定死亡、复活。'
                : '现在不能更正，需要时先撤销上次操作。'}
            </p>
            {game.victory.good || game.victory.wolf ? (
              <p className="connection-banner" role="status">
                按现在的场面，
                {game.victory.good && game.victory.wolf
                  ? '双方都'
                  : game.victory.good
                    ? '好人'
                    : '狼人'}
                已满足胜利条件。
              </p>
            ) : null}
            {game.hasSheriffRule && !game.election ? (
              <div className="sheriff-field">
                <label htmlFor="sheriff-seat">警长</label>
                <select
                  id="sheriff-seat"
                  disabled={isBusy || !canCorrectSheriff}
                  value={game.sheriff?.seat ?? ''}
                  onChange={(event) =>
                    void run({
                      type: 'correctSheriff',
                      seat:
                        event.target.value === ''
                          ? null
                          : Number(event.target.value),
                    })
                  }
                >
                  <option value="">没有警长</option>
                  {[...names]
                    .filter(([seat]) => seat !== HOST_SEAT)
                    .map(([seat, name]) => (
                      <option key={seat} value={seat}>
                        {seat} 号 {name}
                      </option>
                    ))}
                </select>
              </div>
            ) : null}
            <CardBoard
              game={game}
              names={names}
              onCorrect={canCorrect ? setEditedCard : null}
            />
          </section>

          {game.log.length > 0 ? (
            <details className="game-panel game-log">
              <summary>复盘记录（{game.log.length} 条）</summary>
              <ol>
                {game.log.map((entry, index) => (
                  <li key={index}>
                    <small>第 {entry.round} 轮</small>{' '}
                    {formatLogEntry(entry, game.cards, roleNames)}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </>
      ) : null}

      <details className="game-panel game-log">
        <summary>结束游戏或解散房间</summary>
        <div className="end-game-choices">
          {OUTCOMES.map((outcome) => (
            <button
              key={outcome}
              className="secondary-button"
              type="button"
              disabled={isBusy || game.stage === 'over'}
              onClick={() => setConfirmation({ type: 'end', outcome })}
            >
              {OUTCOME_LABELS[outcome]}
              {game.decisiveWinner === outcome ? '（系统判定）' : ''}
            </button>
          ))}
        </div>
        <button
          className="secondary-button full-width"
          type="button"
          disabled={isBusy}
          onClick={() => setConfirmation({ type: 'close' })}
        >
          解散房间并返回配置
        </button>
      </details>

      {editedCard ? (
        <CorrectCardDialog
          card={editedCard}
          roleChoices={game.roleChoices}
          isUpperAlive={game.cards.some(
            (card) =>
              card.seat === editedCard.seat &&
              card.slot === 'upper' &&
              card.status !== 'dead',
          )}
          onCancel={() => setEditedCard(null)}
          onConfirm={(change: {
            roleId: string;
            status: CardStatus;
            allowsSkill: boolean;
          }) =>
            void run({
              type: 'correctCard',
              cardKey: editedCard.key,
              ...change,
            })
          }
        />
      ) : null}
      {confirmation ? (
        <ConfirmDialog
          title={
            confirmation.type === 'close'
              ? '解散这个房间？'
              : `以${OUTCOME_LABELS[confirmation.outcome]}结束游戏？`
          }
          confirmLabel={confirmation.type === 'close' ? '解散房间' : '结束游戏'}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            const current = confirmation;
            setConfirmation(null);
            void run(
              current.type === 'close'
                ? { type: 'closeRoom' }
                : { type: 'endGame', outcome: current.outcome },
            );
          }}
        >
          {confirmation.type === 'close'
            ? '所有玩家都会离开，身份和记录会立即删除。'
            : '所有玩家都会看到这个结果。还没有结算的效果不再执行。'}
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
