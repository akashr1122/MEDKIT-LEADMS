import { useState, useCallback, useEffect } from 'react';
import { toast } from 'react-toastify';
import api from './api';

export default function useStatuses(pipeline) {
  const [data, setData] = useState({ statuses: [], agentsCanAddStatus: false });
  const refresh = useCallback(async () => {
    try {
      setData((await api.get('/statuses')).data);
    } catch {
      toast.error('Could not load lead statuses.');
    }
  }, []);
  useEffect(() => {
    refresh();
  }, [refresh]);

  const statuses = data.statuses.filter((s) => s.pipeline === pipeline);
  return { statuses, refresh, canAdd: data.agentsCanAddStatus };
}
