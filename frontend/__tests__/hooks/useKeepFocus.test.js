import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { useKeepFocus } from '../../hooks/useKeepFocus';

function List({ inDialog = false }) {
  const [rows, setRows] = useState(['One', 'Two', 'Three']);
  useKeepFocus();
  const list = rows.map((row) => (
    <div key={row}>
      <button onClick={() => setRows(rows.filter((other) => other !== row))}>{row}</button>
      <button disabled>Locked</button>
    </div>
  ));
  return (
    <main id="main-content">
      <header className="app-header"><button>Account</button></header>
      <h1>List</h1>
      <input aria-label="Search" />
      {inDialog ? <dialog open>{list}</dialog> : list}
      <p>Text</p>
    </main>
  );
}

const row = (name) => screen.getByRole('button', { name });
async function remove(name) {
  act(() => row(name).focus());
  await act(async () => { fireEvent.click(row(name)); });
}

describe.each([[false], [true]])('focus after a row is removed (in a dialog: %s)', (inDialog) => {
  test('goes to the next row, then to the one before, then to the heading', async () => {
    render(<List inDialog={inDialog} />);
    await remove('Two');
    expect(row('Three')).toHaveFocus();
    await remove('Three');
    expect(row('One')).toHaveFocus();
    await remove('One');
    expect(screen.getByRole('heading')).toHaveFocus();
  });
});

test('stays away when the focus was elsewhere or given up', async () => {
  render(<List />);
  act(() => row('Two').focus());
  act(() => screen.getByRole('textbox').focus());
  await act(async () => { fireEvent.click(row('Two')); });
  expect(screen.getByRole('textbox')).toHaveFocus();

  act(() => row('One').focus());
  fireEvent.pointerDown(screen.getByText('Text'));
  act(() => row('One').blur());
  await act(async () => { fireEvent.click(row('One')); });
  expect(document.body).toHaveFocus();
});

test('a pressed button has the focus in Safari too, unless a field keeps it', async () => {
  const seen = [];
  function Page() {
    useKeepFocus();
    return <main id="main-content"><button onClick={() => seen.push(document.activeElement.tagName)}>Menu</button><input /></main>;
  }
  render(<Page />);
  const press = () => { fireEvent.mouseUp(row('Menu')); fireEvent.click(row('Menu')); };
  press();
  act(() => screen.getByRole('textbox').focus());
  press();
  expect(seen).toEqual(['BUTTON', 'INPUT']);
});
