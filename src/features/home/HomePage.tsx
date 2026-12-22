import { Link } from 'react-router-dom';

import { PageCard } from '../../components/PageCard';
import { ProductGlyph } from '../../components/ProductGlyph';

export function HomePage() {
  return (
    <PageCard
      tone="home"
      eyebrow="线下狼人杀 · 上帝助手"
      title="今晚，你坐哪一边？"
      description="上帝配置板子并创建房间，玩家用房间号加入，在自己的手机上看牌。"
    >
      <nav className="action-stack" aria-label="身份选择">
        <Link className="primary-action" to="/host">
          <span className="action-visual" aria-hidden="true">
            <ProductGlyph name="host" />
          </span>
          <span className="action-copy">
            <strong>我是上帝</strong>
            <small>配置板子并创建房间</small>
          </span>
          <svg className="action-arrow" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
        <Link className="secondary-action" to="/join">
          <span className="action-visual" aria-hidden="true">
            <ProductGlyph name="player" />
          </span>
          <span className="action-copy">
            <strong>我是玩家</strong>
            <small>加入房间并查看自己的身份</small>
          </span>
          <svg className="action-arrow" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
      </nav>
    </PageCard>
  );
}
