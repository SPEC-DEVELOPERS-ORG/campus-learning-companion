import { createContext, useContext } from 'react';

const AuthContext = createContext(null);

// Placeholder AuthProvider for Admin and Moderator session state.
export function AuthProvider({ children }) {
  return <AuthContext.Provider value={null}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}
