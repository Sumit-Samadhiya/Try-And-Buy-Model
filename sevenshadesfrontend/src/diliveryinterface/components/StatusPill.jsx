import Chip from '@mui/material/Chip';

const statusColorMap = {
  assigned: { bgcolor: 'rgba(56, 189, 248, 0.2)', color: '#7dd3fc', border: '1px solid rgba(56, 189, 248, 0.45)' },
  on_the_way: { bgcolor: 'rgba(14, 165, 233, 0.25)', color: '#bae6fd', border: '1px solid rgba(56, 189, 248, 0.5)' },
  trial_in_progress: { bgcolor: 'rgba(245, 158, 11, 0.22)', color: '#fde68a', border: '1px solid rgba(251, 191, 36, 0.45)' },
  trial_completed: { bgcolor: 'rgba(168, 85, 247, 0.22)', color: '#e9d5ff', border: '1px solid rgba(192, 132, 252, 0.45)' },
  completed: { bgcolor: 'rgba(16, 185, 129, 0.22)', color: '#6ee7b7', border: '1px solid rgba(52, 211, 153, 0.45)' },
};

const statusLabelMap = {
  assigned: 'Assigned',
  on_the_way: 'On The Way',
  trial_in_progress: 'Trial In Progress',
  trial_completed: 'Trial Completed',
  completed: 'Completed',
};

export default function StatusPill({ status }) {
  const style = statusColorMap[status] || statusColorMap.assigned;
  return (
    <Chip
      label={statusLabelMap[status] || 'Assigned'}
      size="small"
      sx={{
        fontWeight: 800,
        ...style,
      }}
    />
  );
}
