export type VehicleStatus = 'available' | 'reserved' | 'rented' | 'maintenance' | 'inactive';

export type VehicleCategory = 'Scooter' | 'Motorcycle' | 'Sport' | 'Cruiser' | 'Electric' | 'Car';

export interface Vehicle {
  id: string;
  registrationNumber: string;
  brand: string;
  model: string;
  category: VehicleCategory;
  rentalPrice: number;
  securityDeposit: number;
  status: VehicleStatus;
  branchId?: string;
  branchName?: string;
  notes: string;
  weeklyPrice?: number;
  monthlyPrice?: number;
  dailyKmLimit?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleFormData {
  registrationNumber: string;
  brand: string;
  model: string;
  category: VehicleCategory;
  rentalPrice: number;
  securityDeposit: number;
  status: VehicleStatus;
  branchId?: string;
  branchName?: string;
  notes: string;
  weeklyPrice?: number;
  monthlyPrice?: number;
  dailyKmLimit?: string;
}
