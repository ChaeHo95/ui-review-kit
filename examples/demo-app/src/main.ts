import './styles.css';

type PlansPayload = {
  plans?: string[];
  currency?: string;
  error?: string;
};

const variant = import.meta.env.VITE_DEMO_VARIANT === 'head' ? 'head' : 'base';
const pathname = window.location.pathname;
const app = document.getElementById('app');

function renderHome(root: HTMLElement): void {
  const isHead = variant === 'head';
  root.innerHTML = `
    <div class="page-shell ${isHead ? 'variant-head' : 'variant-base'}">
      <header class="site-header ${isHead ? 'site-header--accent' : ''}">
        <div class="brand-group">
          <a class="brand" href="/">Acme Cloud</a>
          <span class="release-pill ${isHead ? 'release-pill--head' : ''}">
            ${isHead ? 'v2.5 Release' : 'v2.4 Stable'}
          </span>
        </div>
        <nav class="site-nav">
          <a href="/">Overview</a>
          <a href="/pricing">Pricing</a>
        </nav>
      </header>

      <main class="landing-main">
        <section class="hero-card ${isHead ? 'hero-card--head' : ''}">
          <span class="eyebrow-badge ${isHead ? 'eyebrow-badge--head' : ''}">
            ${isHead ? 'Automated Visual & API Diffs' : 'Runtime UI QA'}
          </span>
          <h1>Ship frontend changes with runtime checks</h1>
          <p class="hero-copy">
            Compare desktop and mobile snapshots, layout health, console output, and API responses before every merge.
          </p>
          <div class="hero-actions">
            <a class="cta-button ${isHead ? 'cta-button--head' : ''}" href="/pricing">
              ${isHead ? 'Explore pricing plans' : 'View pricing'}
            </a>
            <a class="secondary-button ${isHead ? 'secondary-button--head' : ''}" href="/pricing">
              Inspect live checks
            </a>
          </div>
        </section>

        <section class="kpi-bar ${isHead ? 'kpi-bar--head' : ''}" aria-label="Platform metrics">
          <div class="kpi-item">
            <span class="kpi-value">4 checks</span>
            <span class="kpi-label">Desktop and mobile viewports per pull request</span>
          </div>
          <div class="kpi-item">
            <span class="kpi-value">1.4s</span>
            <span class="kpi-label">Median page capture with disabled CSS animations</span>
          </div>
          <div class="kpi-item">
            <span class="kpi-value">1 HTML file</span>
            <span class="kpi-label">Self-contained portable report for CI artifacts</span>
          </div>
        </section>

        <section class="features-grid" aria-label="Core capabilities">
          <article class="feature-card ${isHead ? 'feature-card--head' : ''}">
            <span class="feature-tag">01 / Visual</span>
            <h2>Pixel diff slider</h2>
            <p>
              Compare full-page base and head captures with interactive split handles, side-by-side layout, and diff heatmaps.
            </p>
          </article>
          <article class="feature-card ${isHead ? 'feature-card--head' : ''}">
            <span class="feature-tag">02 / Layout</span>
            <h2>Overflow and image guard</h2>
            <p>
              Detect horizontal scroll regressions on mobile widths and broken image elements with exact CSS selectors.
            </p>
          </article>
          <article class="feature-card ${isHead ? 'feature-card--head' : ''}">
            <span class="feature-tag">03 / Runtime</span>
            <h2>Console and API diff</h2>
            <p>
              Separate new console or hydration errors from base noise and catch HTTP status and JSON key regressions.
            </p>
          </article>
        </section>
      </main>
    </div>
  `;
}

async function renderPricing(root: HTMLElement): Promise<void> {
  const isHead = variant === 'head';

  root.innerHTML = `
    <div class="page-shell ${isHead ? 'variant-head' : 'variant-base'}">
      <header class="site-header ${isHead ? 'site-header--accent' : ''}">
        <div class="brand-group">
          <a class="brand" href="/">Acme Cloud</a>
          <span class="release-pill ${isHead ? 'release-pill--head' : ''}">
            ${isHead ? 'v2.5 Release' : 'v2.4 Stable'}
          </span>
        </div>
        <nav class="site-nav">
          <a href="/">Overview</a>
          <a href="/pricing">Pricing</a>
        </nav>
      </header>
      <main class="pricing-main">
        <div class="pricing-header">
          <span class="eyebrow-badge ${isHead ? 'eyebrow-badge--head' : ''}">Transparent tiers</span>
          <h1>Plans and pricing</h1>
          <p class="hero-copy">Simple plans for local checks and pull request verification.</p>
        </div>
        ${
          isHead
            ? `
          <div class="pricing-wide-banner">
            Annual enterprise bundle promo banner fixed at 520px width
          </div>
          <img class="pricing-badge" src="/missing-badge.png" alt="Badge" />
        `
            : ''
        }
        <section id="plans-grid" class="plans-grid">
          <p class="loading-state">Loading plans...</p>
        </section>
      </main>
    </div>
  `;

  if (isHead) {
    console.error('Pricing tier sync failed');
  }

  const plansGrid = document.getElementById('plans-grid');
  if (!plansGrid) {
    return;
  }

  try {
    const response = await fetch('/api/plans');
    const data = (await response.json()) as PlansPayload;

    if (!response.ok || !Array.isArray(data.plans)) {
      plansGrid.innerHTML = `
        <div class="error-banner">
          <strong>Unable to sync pricing tiers</strong>
          <p class="error-state">Failed to load plans: ${data.error ?? response.status}</p>
        </div>
      `;
      return;
    }

    const currency = data.currency ?? 'USD';
    const planFeatures = [
      ['Unlimited local runs', 'Desktop and mobile presets', 'Standalone HTML report'],
      ['CI exit code policies', 'JSON summary output', 'Console and API schema diffs'],
    ];

    plansGrid.innerHTML = data.plans
      .map((plan, index) => {
        const isPro = index > 0;
        const features = planFeatures[index] ?? planFeatures[0];
        return `
          <article class="plan-card ${isPro ? 'plan-card--featured' : ''}">
            <div class="plan-card-top">
              <h2>${plan}</h2>
              ${isPro ? '<span class="plan-pill">Popular</span>' : ''}
            </div>
            <p class="plan-price">${isPro ? `29 ${currency}` : `0 ${currency}`}<span>/mo</span></p>
            <p class="plan-desc">${isPro ? 'For teams gating pull requests in CI.' : 'For individual local frontend checks.'}</p>
            <ul class="plan-features">
              ${features.map((item) => `<li>${item}</li>`).join('')}
            </ul>
            <a class="plan-cta ${isPro ? 'plan-cta--primary' : ''}" href="/">Get started</a>
          </article>
        `;
      })
      .join('');
  } catch {
    plansGrid.innerHTML = '<p class="error-state">Network error while loading plans.</p>';
  }
}

if (app) {
  if (pathname === '/pricing') {
    void renderPricing(app);
  } else {
    renderHome(app);
  }
}
