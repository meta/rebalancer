'use client';

import {useContext} from 'react';

import {Box} from '@mui/material';

import {ELLIPSIS_SX} from '@/app/components/table/tableSx';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {COLOR, MONO_TEXT, WEIGHT} from '@/lib/ui-tokens';

import {InPaneContext, useDetailPaneActions} from './DetailPaneContext';

/**
 * An entity name in a table cell or panel that opens its row in the side
 * pane. Optional `display` lets callers render a middle-truncated identifier
 * while keeping the full `id` in tooltip and accessible name.
 */
export default function EntityLink({
  entity,
  id,
  display,
  mono = false,
  strong = false,
}: {
  entity: string;
  id: string;
  display?: string;
  mono?: boolean;
  strong?: boolean;
}) {
  const {open} = useDetailPaneActions();
  // Inside a panel, the entity opens as the next panel, with "Back to …".
  const inPane = useContext(InPaneContext);
  const {handle, runId} = useRebalancerHandle();
  const shown = display ?? id;
  if (handle == null || runId == null || id === '' || id === '-') {
    return (
      <Box
        component="span"
        data-overflow
        title={id}
        sx={{
          ...ELLIPSIS_SX,
          ...(mono ? MONO_TEXT : undefined),
          fontWeight: strong ? WEIGHT.semibold : undefined,
        }}>
        {shown}
      </Box>
    );
  }
  return (
    <Box
      component="button"
      type="button"
      data-overflow
      title={id}
      aria-label={`Show ${entity} ${id}`}
      onClick={e => {
        e.stopPropagation();
        open(
          {kind: 'entity', payload: {entity, id, handle, runId}},
          {push: inPane},
        );
      }}
      onKeyDown={e => e.stopPropagation()}
      sx={{
        ...ELLIPSIS_SX,
        ...(mono ? MONO_TEXT : undefined),
        maxWidth: '100%',
        p: 0,
        border: 0,
        bgcolor: 'transparent',
        font: mono ? undefined : 'inherit',
        fontWeight: strong ? WEIGHT.semibold : undefined,
        color: COLOR.action,
        textAlign: 'inherit',
        cursor: 'pointer',
        '&:hover': {textDecoration: 'underline'},
      }}>
      {shown}
    </Box>
  );
}
