import { useState, type Dispatch, type SetStateAction } from 'react';

/**
 * Selected item id: a local pick wins, otherwise the ?open= deep-link param.
 * When the param changes (new deep link while mounted), the local pick resets.
 */
export function useSelectedId(paramId: string | null): [string | null, Dispatch<SetStateAction<string | null>>] {
  const [picked, setPicked] = useState<string | null>(null);
  const [lastParam, setLastParam] = useState(paramId);
  if (paramId !== lastParam) {
    setLastParam(paramId);
    setPicked(null);
  }
  return [picked ?? paramId, setPicked];
}
