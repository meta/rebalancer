'use client';

import {Box} from '@mui/material';
import {useParams} from 'next/navigation';

import {constraintsObjectivesHref} from '@/app/components/overview/links';
import OverviewTiles from '@/app/components/overview/OverviewTiles';
import PriorityLadder from '@/app/components/overview/PriorityLadder';
import ProblemMap from '@/app/components/overview/ProblemMap';
import RunDetails from '@/app/components/overview/RunDetails';
import TopChanges from '@/app/components/overview/TopChanges';
import {useRunOverviewData} from '@/app/components/overview/useRunOverviewData';
import PageHead, {PageContainer} from '@/app/components/shell/PageHead';
import {useProblemMetadata} from '@/lib/contexts/ProblemMetadataContext';
import {useRebalancerHandle} from '@/lib/contexts/RebalancerHandleContext';
import {decodeRunId, encodeRunId} from '@/lib/run-id';

export default function SummaryPage() {
  const {metadata} = useProblemMetadata();
  const {handle} = useRebalancerHandle();
  const params = useParams<{runId: string}>();
  const {summary, moveSetCount, moveSetDeltas} = useRunOverviewData(
    handle,
    metadata,
  );

  // ProblemMetadataProvider renders children only once metadata has loaded.
  if (metadata == null) {
    return null;
  }

  const basePath = `/run/${encodeRunId(decodeRunId(params.runId))}`;
  const coHref = constraintsObjectivesHref(basePath, {
    dstBase: metadata.hasFinalAssignment ? 'FINAL' : 'INITIAL',
  });

  return (
    <PageContainer>
      <PageHead
        title="Summary"
        sub={[metadata.serviceName, metadata.serviceScope, metadata.solverType]
          .filter(x => x.length > 0)
          .join(' · ')}
      />
      <OverviewTiles
        metadata={metadata}
        summary={summary}
        moveSetCount={moveSetCount}
        coHref={coHref}
      />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)',
          alignItems: 'start',
          gap: 2,
          '@media (max-width: 1180px)': {gridTemplateColumns: '1fr'},
        }}>
        <PriorityLadder
          basePath={basePath}
          summary={summary}
          moveSetDeltas={moveSetDeltas}
          hasFinalAssignment={metadata.hasFinalAssignment}
        />
        <RunDetails metadata={metadata} handle={handle} />
      </Box>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 2,
          '@media (max-width: 1180px)': {gridTemplateColumns: '1fr'},
        }}>
        <TopChanges
          basePath={basePath}
          summary={summary}
          hasFinalAssignment={metadata.hasFinalAssignment}
        />
        <ProblemMap basePath={basePath} metadata={metadata} />
      </Box>
    </PageContainer>
  );
}
