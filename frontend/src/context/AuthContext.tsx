import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { API_BASE, SESSION_KEY } from '../api/client';

interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  restaurantId: string;
  branchId?: string;
  accessToken: string;
}

interface AuthContextType {
  user: User | null;
  isLoading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Restore session from localStorage on app boot and verify with backend
    const stored = localStorage.getItem(SESSION_KEY);
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        if (parsed && parsed.accessToken) {
          fetch(`${API_BASE}/auth/me`, {
            headers: { Authorization: `Bearer ${parsed.accessToken}` },
          })
            .then((res) => {
              if (res.ok) {
                return res.json();
              } else {
                throw new Error('Session invalid');
              }
            })
            .then((resJson) => {
              const meData = resJson.data || resJson;
              const updatedUser: User = {
                ...parsed,
                id: meData.id || parsed.id,
                email: meData.email || parsed.email,
                firstName: meData.firstName || parsed.firstName,
                lastName: meData.lastName || parsed.lastName,
                restaurantId: meData.restaurantId || meData.restaurant?.id || parsed.restaurantId,
                branchId: meData.branchId || parsed.branchId,
                role: Array.isArray(meData.roles) ? meData.roles[0] : parsed.role,
              };
              localStorage.setItem(SESSION_KEY, JSON.stringify(updatedUser));
              setUser(updatedUser);
            })
            .catch(() => {
              localStorage.removeItem(SESSION_KEY);
              setUser(null);
            })
            .finally(() => setIsLoading(false));
          return;
        }
      } catch {
        localStorage.removeItem(SESSION_KEY);
      }
    }
    setIsLoading(false);
  }, []);

  const login = async (email: string, password: string) => {
    // The API verifies the password (Supabase Auth first, then the local hash),
    // so the browser sends it to one place only.
    const res = await fetch(`${API_BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || 'Invalid email or password');
    }

    const data = await res.json();
    const payload = data.data || data;
    const apiUser = payload.user || payload;
    const userData: User = {
      id: apiUser.id,
      email: apiUser.email || email,
      firstName: apiUser.firstName || 'User',
      lastName: apiUser.lastName || '',
      role: Array.isArray(apiUser.roles) ? apiUser.roles[0] : apiUser.role,
      restaurantId: apiUser.restaurantId || '',
      branchId: apiUser.branchId,
      accessToken: payload.accessToken || data.accessToken,
    };

    localStorage.setItem(SESSION_KEY, JSON.stringify(userData));
    setUser(userData);
  };

  const logout = () => {
    localStorage.removeItem(SESSION_KEY);
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, isLoading, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
};
