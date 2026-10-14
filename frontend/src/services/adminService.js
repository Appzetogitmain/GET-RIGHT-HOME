import { axiosInstance } from '../app/admin/store/adminStore';

const adminService = {
  getDashboardStats: async () => {
    const response = await axiosInstance.get('/admin/dashboard-stats');
    return response.data;
  },

  getUsers: async (params) => {
    const response = await axiosInstance.get('/admin/users', { params });
    return response.data;
  },

  createBroker: async (data) => {
    const response = await axiosInstance.post('/admin/users/create-broker', data);
    return response.data;
  },

  getRecommendedBrokers: async (params) => {
    const response = await axiosInstance.get('/admin/recommended-brokers', { params });
    return response.data;
  },

  updateRecommendedBroker: async (id, data) => {
    const response = await axiosInstance.put(`/admin/recommended-brokers/${id}`, data);
    return response.data;
  },

  getPartners: async (params) => {
    const response = await axiosInstance.get('/admin/partners', { params });
    return response.data;
  },

  getHotels: async (params) => {
    const response = await axiosInstance.get('/admin/hotels', { params });
    return response.data;
  },

  getProjects: async (params) => {
    const response = await axiosInstance.get('/admin/projects', { params });
    return response.data;
  },
  getProjectDetails: async (projectId) => {
    const response = await axiosInstance.get(`/admin/project-details/${projectId}`);
    return response.data;
  },
  createProject: async (data) => {
    const response = await axiosInstance.post('/admin/projects', data);
    return response.data;
  },
  updateProject: async (id, data) => {
    const response = await axiosInstance.put(`/admin/projects/${id}`, data);
    return response.data;
  },
  deleteProject: async (projectId) => {
    const id = typeof projectId === 'object' ? (projectId.projectId || projectId._id || projectId.id) : projectId;
    const response = await axiosInstance.delete(`/admin/projects/${id}`, { data: { projectId: id } });
    return response.data;
  },

  getPropertyRequests: async () => {
    const response = await axiosInstance.get('/admin/property-requests');
    return response.data;
  },

  getBookings: async (params) => {
    const response = await axiosInstance.get('/admin/bookings', { params });
    return response.data;
  },

  updateHotelStatus: async (hotelId, status) => {
    const response = await axiosInstance.put('/admin/update-hotel-status', { hotelId, status });
    return response.data;
  },

  getReviews: async (params) => {
    const response = await axiosInstance.get('/admin/reviews', { params });
    return response.data;
  },

  updateReviewStatus: async (reviewId, status) => {
    const response = await axiosInstance.put('/admin/update-review-status', { reviewId, status });
    return response.data;
  },

  deleteReview: async (reviewId) => {
    const response = await axiosInstance.delete('/admin/delete-review', { data: { reviewId } });
    return response.data;
  },

  updateUserStatus: async (userId, isBlocked) => {
    const response = await axiosInstance.put('/admin/update-user-status', { userId, isBlocked });
    return response.data;
  },

  updatePartnerStatus: async (userId, isBlocked) => {
    const response = await axiosInstance.put('/admin/update-partner-status', { userId, isBlocked });
    return response.data;
  },
  updatePartnerApproval: async (userId, status) => {
    const response = await axiosInstance.put('/admin/update-partner-approval', { userId, status });
    return response.data;
  },

  deleteUser: async (userId) => {
    const response = await axiosInstance.delete('/admin/delete-user', { data: { userId } });
    return response.data;
  },

  deletePartner: async (userId) => {
    const response = await axiosInstance.delete('/admin/delete-partner', { data: { userId } });
    return response.data;
  },

  deleteHotel: async (hotelId) => {
    const response = await axiosInstance.delete('/admin/delete-hotel', { data: { hotelId } });
    return response.data;
  },

  updateBookingStatus: async (bookingId, status) => {
    const response = await axiosInstance.put('/admin/update-booking-status', { bookingId, status });
    return response.data;
  },

  verifyPropertyDocuments: async (propertyId, action, adminRemark) => {
    const response = await axiosInstance.put('/admin/verify-documents', { propertyId, action, adminRemark });
    return response.data;
  },

  getUserDetails: async (userId) => {
    const response = await axiosInstance.get(`/admin/user-details/${userId}`);
    return response.data;
  },

  getPartnerDetails: async (partnerId) => {
    const response = await axiosInstance.get(`/admin/partner-details/${partnerId}`);
    return response.data;
  },

  getHotelDetails: async (hotelId) => {
    const response = await axiosInstance.get(`/admin/hotel-details/${hotelId}`);
    return response.data;
  },

  getBookingDetails: async (bookingId) => {
    const response = await axiosInstance.get(`/admin/booking-details/${bookingId}`);
    return response.data;
  },

  getLegalPages: async (params) => {
    const response = await axiosInstance.get('/admin/legal-pages', { params });
    return response.data;
  },

  saveLegalPage: async (payload) => {
    const response = await axiosInstance.post('/admin/legal-pages', payload);
    return response.data;
  },

  getContactMessages: async (params) => {
    const response = await axiosInstance.get('/admin/contact-messages', { params });
    return response.data;
  },

  updateContactStatus: async (id, status) => {
    const response = await axiosInstance.put(`/admin/contact-messages/${id}/status`, { status });
    return response.data;
  },

  getPlatformSettings: async () => {
    const response = await axiosInstance.get('/admin/platform-settings');
    return response.data;
  },

  updatePlatformSettings: async (payload) => {
    const response = await axiosInstance.put('/admin/platform-settings', payload);
    return response.data;
  },

  updateAdminProfile: async (payload) => {
    const response = await axiosInstance.put('/auth/admin/update-profile', payload);
    return response.data;
  },
  updateProfile: async (payload) => {
    const response = await axiosInstance.put('/auth/update-profile', payload);
    return response.data;
  },
  
  updateAdminPassword: async (payload) => {
    const response = await axiosInstance.put('/admin/update-password', payload);
    return response.data;
  },

  updateFcmToken: async (fcmToken, platform = 'web') => {
    try {
      const response = await axiosInstance.put('/admin/fcm-token', { fcmToken, platform });
      return response.data;
    } catch (error) {
      console.warn('Admin FCM Token Update Failed:', error);
      return null;
    }
  },

  // Notification Methods
  getNotifications: async (page = 1, limit = 20) => {
    const response = await axiosInstance.get('/admin/notifications', { params: { page, limit } });
    return response.data;
  },

  sendNotification: async (payload) => {
    const response = await axiosInstance.post('/admin/notifications/send', payload);
    return response.data;
  },

  markAllNotificationsRead: async () => {
    const response = await axiosInstance.put('/admin/notifications/read-all');
    return response.data;
  },

  deleteNotifications: async (ids) => {
    const response = await axiosInstance.delete('/admin/notifications', { data: { ids } });
    return response.data;
  },

  // FAQ Management
  getAllFaqs: async (params) => {
    const response = await axiosInstance.get('/faqs/admin', { params });
    return response.data;
  },

  createFaq: async (payload) => {
    const response = await axiosInstance.post('/faqs', payload);
    return response.data;
  },

  updateFaq: async (id, payload) => {
    const response = await axiosInstance.put(`/faqs/${id}`, payload);
    return response.data;
  },

  deleteFaq: async (id) => {
    const response = await axiosInstance.delete(`/faqs/${id}`);
    return response.data;
  },

  getFinanceStats: async () => {
    const response = await axiosInstance.get('/admin/finance');
    return response.data;
  },

  // Category Management
  getAllCategories: async () => {
    const response = await axiosInstance.get('/categories/all');
    return response.data;
  },

  createCategory: async (data) => {
    const response = await axiosInstance.post('/categories', data);
    return response.data;
  },

  updateCategory: async (id, data) => {
    const response = await axiosInstance.put(`/categories/${id}`, data);
    return response.data;
  },

  deleteCategory: async (id) => {
    const response = await axiosInstance.delete(`/categories/${id}`);
    return response.data;
  },

  reorderCategories: async (categories) => {
    const response = await axiosInstance.put('/categories/reorder', { categories });
    return response.data;
  },
  getReelAnalysis: async () => {
    const response = await axiosInstance.get('/admin/reel-analysis');
    return response.data;
  },
  // Banner Management
  getAllBanners: async () => {
    const response = await axiosInstance.get('/banners/admin');
    return response.data;
  },
  createBanner: async (data) => {
    const response = await axiosInstance.post('/banners', data);
    return response.data;
  },
  updateBanner: async (id, data) => {
    const response = await axiosInstance.put(`/banners/${id}`, data);
    return response.data;
  },
  deleteBanner: async (id) => {
    const response = await axiosInstance.delete(`/banners/${id}`);
    return response.data;
  },
  createProperty: async (data) => {
    const response = await axiosInstance.post('/admin/properties', data);
    return response.data;
  },
  updateProperty: async (id, data) => {
    const response = await axiosInstance.put(`/admin/properties/${id}`, data);
    return response.data;
  },
  getEnquiries: async (params) => {
    const response = await axiosInstance.get('/admin/enquiries', { params });
    return response.data;
  },
  getSubscriptionLeads: async (params) => {
    const response = await axiosInstance.get('/admin/subscription-leads', { params });
    return response.data;
  },
  updateEnquiry: async (id, data) => {
    const response = await axiosInstance.put(`/admin/enquiries/${id}`, data);
    return response.data;
  },
  deleteEnquiry: async (id) => {
    const response = await axiosInstance.delete(`/admin/enquiries/${id}`);
    return response.data;
  },

  // Builder Management
  getBuilders: async (params) => {
    const response = await axiosInstance.get('/admin/builders', { params });
    return response.data;
  },
  getPendingBuilders: async () => {
    const response = await axiosInstance.get('/admin/builders/pending');
    return response.data;
  },
  addBuilder: async (data) => {
    const response = await axiosInstance.post('/admin/builders', data);
    return response.data;
  },
  updateBuilder: async (id, data) => {
    const response = await axiosInstance.put(`/admin/builders/${id}`, data);
    return response.data;
  },
  verifyBuilder: async (id, data) => {
    const response = await axiosInstance.put(`/admin/builders/${id}/verify`, data);
    return response.data;
  },
  deleteBuilder: async (id) => {
    const response = await axiosInstance.delete(`/admin/builders/${id}`);
    return response.data;
  },
  uploadImageBase64: async (payload) => {
    const response = await axiosInstance.post('/hotels/upload-base64', payload);
    return response.data;
  },

  // Manager Management
  getManagers: async (params) => {
    const response = await axiosInstance.get('/admin/managers', { params });
    return response.data;
  },
  getManagerDetails: async (id) => {
    const response = await axiosInstance.get(`/admin/managers/${id}`);
    return response.data;
  },
  createManager: async (data) => {
    const response = await axiosInstance.post('/admin/managers', data);
    return response.data;
  },
  updateManager: async (id, data) => {
    const response = await axiosInstance.put(`/admin/managers/${id}`, data);
    return response.data;
  },
  updateManagerPermissions: async (id, permissions) => {
    const response = await axiosInstance.put(`/admin/managers/${id}/permissions`, { permissions });
    return response.data;
  },
  toggleManagerStatus: async (id) => {
    const response = await axiosInstance.put(`/admin/managers/${id}/toggle`);
    return response.data;
  },
  deleteManager: async (id) => {
    const response = await axiosInstance.delete(`/admin/managers/${id}`);
    return response.data;
  },
  getManagerModules: async () => {
    const response = await axiosInstance.get('/managers/modules');
    return response.data;
  },

  // Support Chat
  getSupportConversations: async (params) => {
    const response = await axiosInstance.get('/admin/support/conversations', { params });
    return response.data;
  },
  getSupportMessages: async (userId, params) => {
    const response = await axiosInstance.get(`/admin/support/conversations/${userId}/messages`, { params });
    return response.data;
  },
  sendSupportMessage: async (userId, text) => {
    const response = await axiosInstance.post(`/admin/support/conversations/${userId}/messages`, { text });
    return response.data;
  },
  updateSupportConversationStatus: async (userId, status) => {
    const response = await axiosInstance.patch(`/admin/support/conversations/${userId}/status`, { status });
    return response.data;
  }
};



export default adminService;
