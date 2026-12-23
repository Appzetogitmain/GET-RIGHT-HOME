import React, { useState, useEffect } from 'react';
// Admin axios client: always sends the admin token. The shared `api` client
// prefers a user `token` from localStorage, which made admin calls go out as
// an owner/user and fail with 403.
import { axiosInstance as api } from '../store/adminStore';
import toast from 'react-hot-toast';
import { Search, Star, Crown, Clock, X, Plus, Edit, Trash2, Upload, Image as ImageIcon, Loader2 } from 'lucide-react';

const AdminFeaturedProperties = () => {
  const [activeTab, setActiveTab] = useState('properties'); // 'properties' | 'plans'
  
  // Projects State
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [listType, setListType] = useState('all'); // 'all' | 'projects'

  // Plans State
  const [plans, setPlans] = useState([]);
  const [loadingPlans, setLoadingPlans] = useState(false);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState(null);
  const [planForm, setPlanForm] = useState({ name: '', color: 'amber', description: '', defaultDurationDays: 30, weight: 0 });

  // Property Manage Modal State
  const [selectedProperty, setSelectedProperty] = useState(null);
  const [isPropModalOpen, setIsPropModalOpen] = useState(false);
  const [selectedPlanId, setSelectedPlanId] = useState('None');
  const [durationDays, setDurationDays] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [bannerImage, setBannerImage] = useState('');
  const [uploadingBanner, setUploadingBanner] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalProjects, setTotalProjects] = useState(0);
  const limit = 10;

  useEffect(() => {
    fetchPlans();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchProperties(currentPage, searchQuery);
    }, 300);
    return () => clearTimeout(timer);
  }, [currentPage, searchQuery, listType]);

  const fetchPlans = async () => {
    try {
      setLoadingPlans(true);
      const res = await api.get(`/admin/featured-plans?t=${new Date().getTime()}`);
      if (res.data.success) {
        setPlans(res.data.plans);
      }
    } catch (err) {
      console.error("Fetch plans error:", err);
      toast.error('Failed to load plans');
    } finally {
      setLoadingPlans(false);
    }
  };

  const fetchProperties = async (page = 1, search = '') => {
    try {
      setLoading(true);
      const searchParam = search ? `&search=${encodeURIComponent(search)}` : '';
      const res = await api.get(`/admin/featured-projects?page=${page}&limit=${limit}${searchParam}&type=${listType}&t=${Date.now()}`);
      
      const projectList = res.data?.projects || res.data?.data || (Array.isArray(res.data) ? res.data : []);
      setProjects(projectList);
      
      if (res.data?.meta) {
        setTotalProjects(res.data.meta.total || projectList.length);
        setTotalPages(res.data.meta.totalPages || Math.ceil(projectList.length / limit) || 1);
      } else {
        setTotalProjects(projectList.length);
        setTotalPages(1);
      }
    } catch (err) {
      console.error("Fetch projects error:", err);
      toast.error('Failed to load projects');
    } finally {
      setLoading(false);
    }
  };

  // --- Property Manage Feature Handlers ---
  const handleOpenPropModal = (property) => {
    setSelectedProperty(property);
    setSelectedPlanId(property.featuredDetails?.planId?._id || property.featuredDetails?.planId || (property.featuredDetails?.isFeatured ? 'Standard' : 'None'));
    setDurationDays(property.featuredDetails?.durationDays || '');
    setAdminNotes(property.featuredDetails?.adminNotes || '');
    setBannerImage(property.featuredDetails?.bannerImage || '');
    setIsPropModalOpen(true);
  };

  const handleBannerUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const formData = new FormData();
    formData.append('image', file);

    try {
      setUploadingBanner(true);
      const res = await api.post('/banners/upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' }
      });
      if (res.data?.success && res.data?.url) {
        setBannerImage(res.data.url);
        toast.success('Handpicked banner uploaded!');
      } else {
        toast.error('Failed to upload banner');
      }
    } catch (err) {
      console.error('Banner upload error:', err);
      toast.error(err.response?.data?.message || 'Banner upload failed');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleSaveFeatured = async () => {
    if (uploadingBanner) {
      toast.error('Please wait for banner upload to finish');
      return;
    }
    try {
      const payload = {
        isFeatured: selectedPlanId !== 'None',
        planId: (selectedPlanId !== 'None' && selectedPlanId !== 'Standard') ? selectedPlanId : null,
        durationDays: durationDays ? parseInt(durationDays) : null,
        adminNotes: adminNotes,
        bannerImage: bannerImage || ''
      };

      const res = await api.put(`/admin/featured-projects/${selectedProperty._id}`, payload);
      if (res.data.success) {
        toast.success('Featured status updated!');
        setIsPropModalOpen(false);
        fetchProperties();
      }
    } catch (err) {
      toast.error('Failed to update featured status');
    }
  };

  // --- Plan CRUD Handlers ---
  const handleOpenPlanModal = (plan = null) => {
    if (plan) {
      setEditingPlan(plan);
      setPlanForm({
        name: plan.name, color: plan.color, description: plan.description || '', 
        defaultDurationDays: plan.defaultDurationDays || '', weight: plan.weight || 0
      });
    } else {
      setEditingPlan(null);
      setPlanForm({ name: '', color: 'amber', description: '', defaultDurationDays: 30, weight: 0 });
    }
    setPlanModalOpen(true);
  };

  const handleSavePlan = async () => {
    try {
      if (!planForm.name) return toast.error("Plan name is required");
      if (editingPlan) {
        await api.put(`/admin/featured-plans/${editingPlan._id}`, planForm);
        toast.success("Plan updated");
      } else {
        await api.post('/admin/featured-plans', planForm);
        toast.success("Plan created");
      }
      setPlanModalOpen(false);
      fetchPlans();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Error saving plan');
    }
  };

  const handleDeletePlan = async (id) => {
    if (!window.confirm("Delete this plan? All properties using it will revert to standard featured status.")) return;
    try {
      await api.delete(`/admin/featured-plans/${id}`);
      toast.success("Plan deleted");
      fetchPlans();
      fetchProperties();
    } catch (err) {
      toast.error('Failed to delete plan');
    }
  };

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="mb-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-black text-slate-800 flex items-center gap-2">
            <Star className="text-amber-500 fill-amber-500" /> Handpicked Properties Hub
          </h1>
          <p className="text-sm text-slate-500 mt-1 font-medium">Choose which properties appear as Handpicked on the website, and manage Handpicked tiers (Pro / Gold / Silver).</p>
        </div>
        
        <div className="flex bg-slate-100 p-1 rounded-xl shadow-inner border border-slate-200">
          <button 
            onClick={() => setActiveTab('properties')}
            className={`px-6 py-2 rounded-lg text-sm font-bold transition-all ${activeTab === 'properties' ? 'bg-white text-blue-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Assign Handpicked
          </button>
          <button 
            onClick={() => setActiveTab('plans')}
            className={`px-6 py-2 rounded-lg text-sm font-bold transition-all ${activeTab === 'plans' ? 'bg-white text-purple-600 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Handpicked Tiers
          </button>
        </div>
      </div>

      {activeTab === 'properties' && (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
          {/* Filters & Search */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row gap-4 items-center justify-end">
            <select
              value={listType}
              onChange={(e) => { setListType(e.target.value); setCurrentPage(1); }}
              className="w-full md:w-48 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">All Properties</option>
              <option value="projects">Projects Only</option>
            </select>

            <div className="relative w-full md:w-80">
              <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input 
                type="text" 
                placeholder="Search name, type, or owner..." 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>

          {/* Properties Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-4 font-bold">Property Details</th>
                    <th className="p-4 font-bold">Listed By</th>
                    <th className="p-4 font-bold">Handpicked Status</th>
                    <th className="p-4 font-bold">Duration</th>
                    <th className="p-4 font-bold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading ? (
                    <tr><td colSpan="5" className="p-8 text-center text-slate-400">Loading...</td></tr>
                  ) : projects.length === 0 ? (
                    <tr><td colSpan="5" className="p-8 text-center text-slate-400">No properties found.</td></tr>
                  ) : projects.map(p => (
                    <tr key={p._id} className="hover:bg-slate-50">
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          {(p.featuredDetails?.bannerImage || p.coverImage || p.propertyImages?.[0]) ? (
                            <img
                              src={p.featuredDetails?.bannerImage || p.coverImage || p.propertyImages?.[0]}
                              alt={p.projectName || p.propertyName}
                              className="w-11 h-11 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
                            />
                          ) : (
                            <div className="w-11 h-11 rounded-lg border border-slate-200 bg-slate-50 flex items-center justify-center text-slate-400 shrink-0">
                              <ImageIcon size={16} />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-bold text-slate-800 truncate max-w-[200px]">{p.projectName || p.propertyName}</p>
                            <div className="flex items-center gap-2 mt-0.5">
                              <span className="text-xs text-slate-500">{p.projectType || p.propertyType}</span>
                              {p.featuredDetails?.bannerImage && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100">
                                  Custom Banner
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-4">
                        <p className="text-xs font-bold text-slate-800">
                          {p.userId?.name || p.userId?.companyName || 'Builder Listing'}
                        </p>
                      </td>
                      <td className="p-4">
                        {p.featuredDetails?.isFeatured ? (
                          <span className={`px-2 py-1 bg-amber-100 text-amber-700 border border-amber-200 rounded-md text-xs font-bold flex items-center gap-1 w-max`}>
                            <Star size={12} className="fill-amber-500 text-amber-500"/> {(p.featuredDetails.planName && p.featuredDetails.planName !== 'None') ? `Handpicked · ${p.featuredDetails.planName}` : 'Handpicked'}
                          </span>
                        ) : <span className="text-xs text-slate-400 font-medium">Not Handpicked</span>}
                      </td>
                      <td className="p-4">
                        {p.featuredDetails?.isFeatured && p.featuredDetails.durationDays ? (
                          <span className="text-xs font-bold text-emerald-600">{p.featuredDetails.durationDays} Days</span>
                        ) : p.featuredDetails?.isFeatured ? (
                          <span className="text-xs font-bold text-emerald-600">Infinite</span>
                        ) : '-'}
                      </td>
                      <td className="p-4 text-right">
                        <button 
                          onClick={() => handleOpenPropModal(p)}
                          className="px-3 py-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                        >
                          Manage Handpicked
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Server-Side Pagination Bar */}
            {totalPages > 1 && (
              <div className="p-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between">
                <span className="text-xs text-slate-500 font-bold uppercase">
                  Total Projects: {totalProjects} (Page {currentPage} of {totalPages})
                </span>
                <div className="flex gap-2">
                  <button
                    disabled={currentPage === 1}
                    onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase border ${currentPage === 1 ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white text-slate-700 hover:bg-slate-100'}`}
                  >
                    Previous
                  </button>
                  <button
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase border ${currentPage >= totalPages ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white text-slate-700 hover:bg-slate-100'}`}
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'plans' && (
        <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="flex justify-end">
            <button 
              onClick={() => handleOpenPlanModal()}
              className="flex items-center gap-2 bg-slate-900 text-white px-4 py-2 rounded-xl text-sm font-bold hover:bg-slate-800"
            >
              <Plus size={16} /> Create New Plan
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {plans.map(plan => (
              <div key={plan._id} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 relative overflow-hidden">
                <div className={`absolute top-0 left-0 w-full h-1 bg-${plan.color}-500`}></div>
                <div className="flex justify-between items-start mb-4">
                  <div className={`px-3 py-1 bg-${plan.color}-100 text-${plan.color}-700 rounded-lg text-sm font-black flex items-center gap-2 w-max`}>
                    <Crown size={14} /> {plan.name}
                  </div>
                  <div className="flex gap-2">
                    <button onClick={() => handleOpenPlanModal(plan)} className="text-slate-400 hover:text-blue-600"><Edit size={16}/></button>
                    <button onClick={() => handleDeletePlan(plan._id)} className="text-slate-400 hover:text-red-600"><Trash2 size={16}/></button>
                  </div>
                </div>
                <p className="text-xs text-slate-500 mb-4 h-10">{plan.description}</p>
                <div className="flex justify-between items-center text-xs font-bold border-t border-slate-100 pt-3">
                  <span className="text-slate-600">Default: {plan.defaultDurationDays} Days</span>
                  <span className="text-slate-600">Weight: {plan.weight}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Property Tag Modal */}
      {isPropModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center shrink-0">
              <div>
                <h3 className="text-lg font-bold text-slate-800">Make Handpicked</h3>
                <p className="text-xs text-slate-500">{selectedProperty?.projectName || selectedProperty?.propertyName}</p>
              </div>
              <button onClick={() => setIsPropModalOpen(false)} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>
            <div className="p-5 space-y-5 overflow-y-auto flex-1">
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase block mb-2">Choose a tier (any option except Remove makes it Handpicked)</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => setSelectedPlanId('None')}
                    className={`p-3 rounded-xl border-2 text-left ${selectedPlanId === 'None' ? 'border-red-500 bg-red-50' : 'border-slate-100'}`}
                  >
                    <div className="font-bold text-sm">Remove (Not Handpicked)</div>
                  </button>
                  <button
                    onClick={() => { setSelectedPlanId('Standard'); setDurationDays(''); }}
                    className={`p-3 rounded-xl border-2 text-left ${selectedPlanId === 'Standard' ? 'border-blue-500 bg-blue-50' : 'border-slate-100'}`}
                  >
                    <div className="font-bold text-sm">Handpicked (Standard)</div>
                  </button>
                  {plans.map(plan => (
                    <button
                      key={plan._id}
                      onClick={() => { setSelectedPlanId(plan._id); setDurationDays(plan.defaultDurationDays); }}
                      className={`p-3 rounded-xl border-2 text-left ${selectedPlanId === plan._id ? `border-${plan.color}-500 bg-${plan.color}-50` : 'border-slate-100'}`}
                    >
                      <div className="font-bold text-sm">{plan.name}</div>
                    </button>
                  ))}
                </div>
              </div>
              {selectedPlanId !== 'None' && (
                <>
                  {/* Handpicked Banner Image (Home Page Card) */}
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="text-xs font-bold text-slate-500 uppercase">
                        Home Card Banner (Optional)
                      </label>
                      {bannerImage && (
                        <button
                          type="button"
                          onClick={() => setBannerImage('')}
                          className="text-xs font-bold text-red-600 hover:underline"
                        >
                          Reset to Default Photo
                        </button>
                      )}
                    </div>

                    <div className="border-2 border-dashed border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-3">
                      {bannerImage ? (
                        <div className="relative rounded-lg overflow-hidden border border-slate-200 bg-white">
                          <img
                            src={bannerImage}
                            alt="Handpicked Banner Preview"
                            className="w-full h-36 object-contain bg-slate-100"
                          />
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500 text-center py-2">
                          Currently using property&apos;s default 1st photo. Upload a custom banner or pick one below.
                        </p>
                      )}

                      <div className="flex items-center gap-2">
                        <label className="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-white border border-slate-200 hover:border-blue-400 text-xs font-bold text-slate-700 cursor-pointer transition-colors">
                          {uploadingBanner ? (
                            <>
                              <Loader2 size={14} className="animate-spin text-blue-600" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Upload size={14} className="text-blue-600" />
                              <span>{bannerImage ? 'Change Banner Image' : 'Upload Custom Banner'}</span>
                            </>
                          )}
                          <input
                            type="file"
                            accept="image/*"
                            onChange={handleBannerUpload}
                            disabled={uploadingBanner}
                            className="hidden"
                          />
                        </label>
                      </div>

                      {Array.isArray(selectedProperty?.propertyImages) && selectedProperty.propertyImages.length > 0 && (
                        <div>
                          <p className="text-[11px] font-semibold text-slate-500 mb-1.5">Or pick from property photos:</p>
                          <div className="flex gap-2 overflow-x-auto pb-1">
                            {selectedProperty.propertyImages
                              .filter((u) => typeof u === 'string' && u.trim() && !/\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(u) && !u.includes('youtube.com') && !u.includes('youtu.be'))
                              .slice(0, 8)
                              .map((imgUrl, i) => (
                                <button
                                  key={i}
                                  type="button"
                                  onClick={() => setBannerImage(imgUrl)}
                                  className={`relative w-14 h-12 rounded-lg overflow-hidden border-2 shrink-0 transition-all ${bannerImage === imgUrl ? 'border-blue-600 ring-2 ring-blue-500/30' : 'border-slate-200 hover:border-slate-400'}`}
                                >
                                  <img src={imgUrl} alt={`Option ${i + 1}`} className="w-full h-full object-cover" />
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-bold text-slate-500 uppercase block mb-2">Duration (Days)</label>
                    <input type="number" placeholder="Leave empty for infinite" value={durationDays} onChange={e => setDurationDays(e.target.value)} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none"/>
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-500 uppercase block mb-2">Admin Note</label>
                    <textarea value={adminNotes} onChange={e => setAdminNotes(e.target.value)} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none resize-none h-20"/>
                  </div>
                </>
              )}
            </div>
            <div className="p-5 border-t border-slate-100 flex justify-end gap-3 bg-slate-50 shrink-0">
              <button onClick={() => setIsPropModalOpen(false)} className="px-5 py-2 rounded-xl text-slate-600 font-bold hover:bg-slate-200">Cancel</button>
              <button onClick={handleSaveFeatured} disabled={uploadingBanner} className="px-5 py-2 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700 disabled:opacity-60">Save Handpicked</button>
            </div>
          </div>
        </div>
      )}

      {/* Plan CRUD Modal */}
      {planModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="p-5 border-b border-slate-100 flex justify-between items-center">
              <h3 className="text-lg font-bold text-slate-800">{editingPlan ? 'Edit Plan' : 'Create Plan'}</h3>
              <button onClick={() => setPlanModalOpen(false)} className="text-slate-400 hover:text-slate-600"><X size={20} /></button>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Plan Name</label>
                <input type="text" value={planForm.name} onChange={e => setPlanForm({...planForm, name: e.target.value})} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none" placeholder="e.g. Platinum"/>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Color Theme (Tailwind)</label>
                <select value={planForm.color} onChange={e => setPlanForm({...planForm, color: e.target.value})} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none">
                  <option value="slate">Slate</option>
                  <option value="amber">Gold / Amber</option>
                  <option value="purple">Purple (Pro)</option>
                  <option value="emerald">Green</option>
                  <option value="blue">Blue</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Default Duration (Days)</label>
                <input type="number" value={planForm.defaultDurationDays} onChange={e => setPlanForm({...planForm, defaultDurationDays: e.target.value})} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none"/>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Sorting Weight (Higher = Top)</label>
                <input type="number" value={planForm.weight} onChange={e => setPlanForm({...planForm, weight: e.target.value})} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none"/>
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500 uppercase block mb-1">Description</label>
                <textarea value={planForm.description} onChange={e => setPlanForm({...planForm, description: e.target.value})} className="w-full px-4 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 outline-none resize-none"/>
              </div>
            </div>
            <div className="p-4 border-t border-slate-100 flex justify-end gap-3 bg-slate-50">
              <button onClick={() => setPlanModalOpen(false)} className="px-5 py-2 rounded-xl text-slate-600 font-bold hover:bg-slate-200">Cancel</button>
              <button onClick={handleSavePlan} className="px-5 py-2 rounded-xl bg-slate-900 text-white font-bold hover:bg-slate-800">Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AdminFeaturedProperties;
