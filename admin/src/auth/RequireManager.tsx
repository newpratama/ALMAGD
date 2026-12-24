import React from 'react';
import { RequireRole } from './RequireRole';

export const RequireManager: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return <RequireRole allowedRoles={['manager']}>{children}</RequireRole>;
};
