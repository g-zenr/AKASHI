import { run } from 'axe-core';
import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import Tasks from '../screens/Tasks';
import { CaptureDialog } from '../shell/CaptureDialog';
import { AppShell } from '../shell/AppShell';
import { installMockFetch, type MockController } from '../test/mockApi';
import { renderWithProviders } from '../test/render';

describe('accessibility (axe)', () => {
  let mock: MockController;

  beforeEach(() => {
    mock = installMockFetch();
  });

  afterEach(() => {
    mock.restore();
  });

  it('tasks screen inside the shell has no axe violations', async () => {
    const { container } = renderWithProviders(
      <AppShell>
        <Tasks />
      </AppShell>,
      { route: '/tasks' },
    );
    await screen.findByRole('checkbox', { name: /Complete Write weekly review/ });
    const results = await run(container);
    expect(results.violations).toEqual([]);
  });

  it('quick capture dialog has no axe violations', async () => {
    const { container } = renderWithProviders(<CaptureDialog open onClose={() => undefined} />);
    await screen.findByLabelText(/What’s on your mind\?/);
    const results = await run(container);
    expect(results.violations).toEqual([]);
  });
});
